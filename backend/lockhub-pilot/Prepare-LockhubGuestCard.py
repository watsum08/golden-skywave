"""Prepare a Guest Card form and optionally issue one short-lived spare test card."""

import argparse
from contextlib import contextmanager, suppress
import ctypes
from ctypes import wintypes
from datetime import datetime, timedelta, timezone
from getpass import getpass
import json
import os
from pathlib import Path
import re
import tempfile
import time
from uuid import uuid4

import pywintypes
import win32api
import win32con
import win32console
import win32cred
import win32gui
import win32process


user32 = ctypes.WinDLL("user32", use_last_error=True)
send_message = user32.SendMessageTimeoutW
send_message.argtypes = (
    wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
    wintypes.UINT, wintypes.UINT, ctypes.POINTER(ctypes.c_size_t),
)
send_message.restype = wintypes.LPARAM
root_window = user32.GetAncestor
root_window.argtypes = (wintypes.HWND, wintypes.UINT)
root_window.restype = wintypes.HWND
CREDENTIAL_TARGET = "GoldenSkyWave/PMS/LockhubPilot"
query_process_image = ctypes.WinDLL("kernel32", use_last_error=True).QueryFullProcessImageNameW
query_process_image.argtypes = (wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD))
query_process_image.restype = wintypes.BOOL


@contextmanager
def console_without_quick_edit():
    quick_edit, extended_flags = 0x0040, 0x0080
    console = None
    original_mode = None
    try:
        console = win32console.GetStdHandle(win32console.STD_INPUT_HANDLE)
        if console is not None:
            mode = console.GetConsoleMode()
            if mode & quick_edit:
                console.SetConsoleMode((mode | extended_flags) & ~quick_edit)
                original_mode = mode
    except pywintypes.error:
        # Redirected input or a host without a console still supports the pilot.
        pass
    try:
        yield
    finally:
        if original_mode is not None:
            with suppress(pywintypes.error):
                console.SetConsoleMode(original_mode)


def owner(window):
    return win32process.GetWindowThreadProcessId(window)[1]


def process_image(process):
    try:
        handle = win32api.OpenProcess(0x1000, False, process)  # PROCESS_QUERY_LIMITED_INFORMATION
    except win32api.error:
        return None
    try:
        buffer = ctypes.create_unicode_buffer(32768)
        size = wintypes.DWORD(len(buffer))
        if query_process_image(int(handle), 0, buffer, ctypes.byref(size)):
            return buffer.value.casefold()
        return None
    finally:
        handle.Close()


def child_windows(window, include_hidden=False):
    controls = []
    win32gui.EnumChildWindows(window, lambda child, _: controls.append(child) or True, None)
    if include_hidden:
        # Child visibility can come from a hidden parent. Each usable control still has WS_VISIBLE.
        return [child for child in controls if win32gui.GetWindowLong(child, win32con.GWL_STYLE) & win32con.WS_VISIBLE]
    return [child for child in controls if win32gui.IsWindowVisible(child)]


def read_text(window):
    buffer = ctypes.create_unicode_buffer(256)
    message(window, win32con.WM_GETTEXT, len(buffer), buffer)
    return buffer.value.strip()


def message(window, code, wparam, buffer):
    return send(window, code, wparam, ctypes.addressof(buffer))


def send(window, code, wparam, lparam):
    result = ctypes.c_size_t()
    ctypes.set_last_error(0)
    if not send_message(window, code, wparam, lparam,
                        win32con.SMTO_ABORTIFHUNG, 700, ctypes.byref(result)):
        raise RuntimeError(f"Windows message failed with error {ctypes.get_last_error()}.")
    return result.value


def is_guest_dialog(window, title, include_hidden=False):
    if title:
        return win32gui.GetWindowText(window).strip().casefold() == title.casefold()
    controls = dialog_controls(window, owner(window), include_hidden)
    return bool(controls["rooms"] and controls["guest_anchors"])


def top_windows(process=None):
    windows = []
    win32gui.EnumWindows(lambda window, _: windows.append(window) or True, None)
    return [window for window in windows if process is None or owner(window) == process]


def visible_windows(process=None):
    return [window for window in top_windows(process) if win32gui.IsWindowVisible(window)]


def guest_dialogs(process, title):
    return [window for window in visible_windows(process) if is_guest_dialog(window, title)]


def room_label(text, number):
    pattern = r"(?:Room\s+(?:No\.?\s*)?|[\w .]+-)?"
    return re.fullmatch(pattern + re.escape(number), text, re.IGNORECASE) is not None


def room_tile(main, process, number):
    matches = []
    for child in child_windows(main):
        if owner(child) != process:
            continue
        cls = win32gui.GetClassName(child)
        if cls != "Static" and not cls.startswith("SWT_"):
            continue
        if room_label(read_text(child), number):
            matches.append(child)
    if len(matches) != 1:
        raise RuntimeError("The room grid did not expose a unique matching Windows label.")
    return matches[0]


def click_background_room(main, process, number):
    if (not win32gui.IsWindow(main) or not win32gui.IsWindowVisible(main)
            or win32gui.IsIconic(main) or owner(main) != process or root_window(main, 2) != main):
        raise RuntimeError("Use the current, non-minimized Lockhub room-grid window handle.")
    tile = room_tile(main, process, number)
    left, top, right, bottom = win32gui.GetClientRect(tile)
    if right <= left or bottom <= top:
        raise RuntimeError("The room control has no usable client area.")
    click_background_control(main, tile, process, ((left + right) // 2, (top + bottom) // 2), number)


def click_background_control(main, tile, process, coordinates, expected_label=None):
    point = win32api.MAKELONG(*coordinates)
    clicks = (
        (win32con.WM_LBUTTONDOWN, win32con.MK_LBUTTON),
        (win32con.WM_LBUTTONUP, 0),
        (win32con.WM_LBUTTONDBLCLK, win32con.MK_LBUTTON),
        (win32con.WM_LBUTTONUP, 0),
    )
    for event, flags in clicks:
        if (not win32gui.IsWindow(tile) or owner(tile) != process or root_window(tile, 2) != main
                or (expected_label is not None and not room_label(read_text(tile), expected_label))):
            raise RuntimeError("The selected room control changed. No further clicks were sent.")
        send(tile, event, flags, point)


def grid_signature(window):
    return {
        "title": win32gui.GetWindowText(window).strip(),
        "class": win32gui.GetClassName(window),
        "client": list(win32gui.GetClientRect(window)),
    }


def tile_signature(main, tile):
    left, top, right, bottom = win32gui.GetWindowRect(tile)
    x, y = win32gui.ScreenToClient(main, (left, top))
    return {
        "class": win32gui.GetClassName(tile),
        "bounds": [x, y, right - left, bottom - top],
        "client": list(win32gui.GetClientRect(tile)),
    }


def location_list(main, include_hidden=False):
    try:
        from pywinauto.controls.common_controls import ListViewWrapper
        from pywinauto.win32_element_info import HwndElementInfo
    except ImportError as error:
        raise RuntimeError("Install pywinauto==0.6.9 before using floor-aware room maps.") from error

    matches = []
    for control in child_windows(main, include_hidden):
        if win32gui.GetClassName(control) != "SysListView32":
            continue
        view = ListViewWrapper(HwndElementInfo(control))
        if not 4 <= view.item_count() <= 30:
            continue
        items = [view.get_item(index) for index in range(view.item_count())]
        labels = [item.text().strip() for item in items]
        prefixes = {
            label[:-2] for label in labels if label.endswith("-2")
            and label[:-2] + "-3" in labels and label[:-2] + "-4" in labels
        }
        if "All" in labels and len(prefixes) == 1 and len(set(labels)) == len(labels):
            matches.append((control, dict(zip(labels, items)), prefixes.pop()))
    if len(matches) > 1:
        raise RuntimeError("Could not uniquely identify Lockhub's Location sidebar.")
    return matches[0] if matches else None


def selected_room_floor(main, room):
    location = location_list(main)
    if location is None:
        raise RuntimeError("Could not read the Location sidebar. Switch to the room grid and select its floor.")
    _, items, prefix = location
    expected = prefix + "-" + room[0]
    if expected not in items or not items[expected].is_selected():
        raise RuntimeError(f"Select {expected} in the Location sidebar before mapping room {room}.")
    return expected


def select_saved_floor(main, mapping, include_hidden=False):
    floor = mapping.get("floor")
    if not floor:
        return True
    location = location_list(main, include_hidden)
    if location is None:
        return False
    control, items, prefix = location
    if floor not in (prefix + "-2", prefix + "-3", prefix + "-4") or floor not in items:
        raise RuntimeError(f"The saved Location filter {floor} is missing. Capture the room again.")
    item = items[floor]
    if item.is_selected():
        return True
    bounds = item.rectangle()
    x, y = (bounds.left + bounds.right) // 2, (bounds.top + bounds.bottom) // 2
    left, top, right, bottom = win32gui.GetClientRect(control)
    if not (left <= x < right and top <= y < bottom):
        raise RuntimeError(f"The Location entry {floor} is scrolled out of view. Expose it in the sidebar and retry.")
    if root_window(control, 2) != main or owner(control) != owner(main) or item.text().strip() != floor:
        raise RuntimeError("The Location control changed before selection.")
    point = win32api.MAKELONG(x, y)
    # Queue both messages before checking selection so the UI thread can finish the click.
    win32gui.PostMessage(control, win32con.WM_LBUTTONDOWN, win32con.MK_LBUTTON, point)
    win32gui.PostMessage(control, win32con.WM_LBUTTONUP, 0, point)
    for _ in range(15):
        if item.is_selected():
            print(f"Selected Location filter {floor}.", flush=True)
            return True
        time.sleep(0.1)
    raise RuntimeError(f"Lockhub did not select {floor}. Select it manually and retry.")


def capture_mapping(main, tile, coordinates):
    return {"grid": grid_signature(main), "tile": tile_signature(main, tile),
            "point": list(coordinates), "image": process_image(owner(main))}


def read_room_map(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as error:
        raise RuntimeError("The room map could not be read.") from error
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("rooms"), dict):
        raise RuntimeError("The room map has an unsupported format.")
    return data


def save_room_maps(path, mappings):
    data = read_room_map(path) or {"version": 1, "rooms": {}}
    data["rooms"].update(mappings)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as output:
            temporary = Path(output.name)
            json.dump(data, output, indent=2)
            output.write("\n")
        temporary.replace(path)
    except OSError as error:
        raise RuntimeError("The room map could not be saved.") from error
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)
    print(f"Saved {len(mappings)} room position(s) in {path}.")


def save_room_map(path, room, mapping):
    save_room_maps(path, {room: mapping})


def saved_room(path, room):
    data = read_room_map(path)
    mapping = data["rooms"].get(room) if data else None
    if not isinstance(mapping, dict):
        raise RuntimeError(f"No saved tile for room {room}. Capture and verify it first.")
    return mapping


def matching_grids(process, mapping, include_hidden=False):
    image = mapping.get("image")
    if process is None and not image:
        raise RuntimeError("This map predates automatic Lockhub discovery. Capture the room again or supply its PID.")
    windows = top_windows(process) if include_hidden else visible_windows(process)
    return [window for window in windows
            if win32gui.IsWindowEnabled(window) and not win32gui.IsIconic(window)
            and grid_signature(window) == mapping.get("grid")
            and (process is not None or process_image(owner(window)) == image)]


def diagnose_grid(process, mapping):
    expected = mapping["grid"]
    print(f"Saved grid: {expected['client'][2]} x {expected['client'][3]} client pixels.")
    candidates = 0
    for window in visible_windows(process):
        pid = owner(window)
        current = grid_signature(window)
        same_image = bool(mapping.get("image")) and process_image(pid) == mapping["image"]
        if not same_image and current["title"] != expected["title"]:
            continue
        candidates += 1
        geometry = current["client"]
        print(f"PID {pid} | window {window} | client {geometry[2]} x {geometry[3]} | "
              f"executable match: {same_image} | title match: {current['title'] == expected['title']} | "
              f"class match: {current['class'] == expected['class']} | minimized: {bool(win32gui.IsIconic(window))}")
    if not candidates:
        print("No visible Lockhub window matched the saved executable or title in this Windows session.")


class EncoderDisconnected(RuntimeError):
    def __init__(self):
        super().__init__("Lockhub reports that the card encoder is disconnected. Reconnect the encoder, clear the warning in Lockhub, and retry.")


class CardIssueUnknown(RuntimeError):
    pass


class CardEncoderFailed(RuntimeError):
    pass


class CardRecycleError(RuntimeError):
    pass


ENCODER_DISCONNECTED_MESSAGES = {
    "no encoder connected", "no encoder is connected", "no encoder connection",
    "card encoder no connection", "encoder not connected",
}


def no_encoder_popup(image=None, process=None, include_hidden=False):
    if not image and process is None:
        return None
    windows = top_windows(process) if include_hidden else visible_windows(process)
    for dialog in windows:
        if win32gui.GetClassName(dialog) != "#32770" or (image and process_image(owner(dialog)) != image):
            continue
        children = child_windows(dialog, include_hidden)
        messages = [read_text(child).casefold().rstrip(".!").strip() for child in children
                    if win32gui.GetClassName(child) == "Static"]
        if not any(text in ENCODER_DISCONNECTED_MESSAGES for text in messages):
            continue
        buttons = [child for child in children if win32gui.GetClassName(child) == "Button"]
        ok = buttons[0] if len(buttons) == 1 and win32gui.IsWindowEnabled(buttons[0]) and (
            read_text(buttons[0]).replace("&", "").casefold() == "ok"
        ) else None
        return dialog, ok
    return None


def acknowledge_hidden_encoder_warning(image, popup):
    dialog, button = popup
    if (not button or no_encoder_popup(image, owner(dialog), include_hidden=True) != popup
            or owner(button) != owner(dialog) or root_window(button, 2) != dialog):
        raise RuntimeError("The hidden encoder warning could not be verified. Lockhub will be restored for review.")
    control_id = win32gui.GetDlgCtrlID(button)
    if not 0 < control_id <= 0xffff:
        raise RuntimeError("The verified warning's OK button has no usable Windows control ID.")
    print("Acknowledging the hidden development-PC encoder warning.", flush=True)
    # Use the verified button's actual ID, even when the caption is OK and the ID is not IDOK.
    send(dialog, win32con.WM_COMMAND, win32api.MAKELONG(control_id, win32con.BN_CLICKED), button)


def store_login():
    username = input("Lockhub username: ").strip()
    password = getpass("Lockhub password (hidden): ")
    if not username or not password or "\0" in username or "\0" in password:
        raise RuntimeError("Enter a nonempty username and password.")
    win32cred.CredWrite({
        "Type": win32cred.CRED_TYPE_GENERIC,
        "TargetName": CREDENTIAL_TARGET,
        "UserName": username,
        "CredentialBlob": password,
        "Persist": win32cred.CRED_PERSIST_LOCAL_MACHINE,
    }, 0)
    print("Saved the Lockhub login in Windows Credential Manager for this Windows user.")


def read_login():
    try:
        entry = win32cred.CredRead(CREDENTIAL_TARGET, win32cred.CRED_TYPE_GENERIC, 0)
        username = entry["UserName"]
        blob = entry["CredentialBlob"]
        password = blob.decode("utf-16-le") if isinstance(blob, bytes) else blob
    except (pywintypes.error, KeyError, UnicodeError) as error:
        raise RuntimeError("Could not read the Lockhub login. Run the helper with --store-login first.") from error
    if not isinstance(password, str) or not username or not password or "\0" in username or "\0" in password:
        raise RuntimeError("The saved Lockhub login is invalid. Run --store-login again.")
    return username, password


def login_controls(image, dialog=None):
    explicit = dialog is not None
    if not explicit:
        dialog = win32gui.GetForegroundWindow()
    if not dialog or process_image(owner(dialog)) != image:
        return None
    labels, buttons, combos, passwords = set(), {}, [], []
    for child in child_windows(dialog, include_hidden=explicit):
        if owner(child) != owner(dialog) or not win32gui.IsWindowEnabled(child):
            continue
        cls = win32gui.GetClassName(child)
        if cls in ("Static", "Button") or cls.startswith("SWT_"):
            text = read_text(child).casefold().replace("&", "").rstrip(": ")
            if cls == "Button":
                buttons.setdefault(text, []).append(child)
            else:
                labels.add(text)
        elif cls == "ComboBox":
            combos.append(child)
        elif cls == "Edit" and win32gui.GetWindowLong(child, win32con.GWL_STYLE) & win32con.ES_PASSWORD:
            passwords.append(child)
    if (not {"user name", "password"} <= labels or len(combos) != 1 or len(passwords) != 1
            or any(len(buttons.get(name, [])) != 1 for name in ("ok", "cancel", "login in and change password"))):
        return None
    change = buttons["login in and change password"][0]
    if send(change, win32con.BM_GETCHECK, 0, 0) != win32con.BST_UNCHECKED:
        raise RuntimeError("The Lockhub change-password option is selected. Clear it before auto sign-in.")
    return dialog, combos[0], passwords[0], buttons["ok"][0]


def submit_login(image, controls, credentials, hidden=False):
    find_controls = lambda: login_controls(image, controls[0]) if hidden else login_controls(image)
    if find_controls() != controls:
        raise RuntimeError("The Lockhub login dialog changed. No credentials were submitted.")
    dialog, combo, password_edit, ok = controls
    username, password = credentials
    if read_text(combo) != username:
        edits = [child for child in child_windows(combo, include_hidden=hidden) if win32gui.GetClassName(child) == "Edit"
                 and win32gui.IsWindowEnabled(child)]
        if len(edits) != 1 or not message(edits[0], win32con.WM_SETTEXT, 0, ctypes.create_unicode_buffer(username)):
            raise RuntimeError("Could not set the Lockhub username. Select it manually and retry.")
        if read_text(combo) != username:
            raise RuntimeError("Could not verify the selected Lockhub username.")
    secret = ctypes.create_unicode_buffer(password)
    try:
        if not message(password_edit, win32con.WM_SETTEXT, 0, secret):
            raise RuntimeError("Lockhub rejected the password field write.")
    finally:
        ctypes.memset(ctypes.addressof(secret), 0, ctypes.sizeof(secret))
    if find_controls() != controls:
        raise RuntimeError("The Lockhub login dialog changed before submission.")
    if hidden:
        post_button_click(dialog, ok)
    else:
        send(ok, win32con.BM_CLICK, 0, 0)
    print("Sent the Lockhub sign-in request. Waiting for the room grid.", flush=True)


def post_button_click(dialog, button):
    parent = win32gui.GetParent(button)
    if (not parent or owner(parent) != owner(dialog) or root_window(button, 2) != dialog
            or not win32gui.IsWindowEnabled(dialog) or not win32gui.IsWindowEnabled(button)):
        raise RuntimeError("Could not verify the enabled Lockhub button and its parent window.")
    # WM_COMMAND carries the low 16 bits of the control ID and the full button handle.
    control_id = win32gui.GetDlgCtrlID(button)
    notification = win32api.MAKELONG(control_id & 0xffff, win32con.BN_CLICKED)
    win32gui.PostMessage(parent, win32con.WM_COMMAND, notification, button)


def position_window(window, *, bottom_right=False):
    try:
        style = win32gui.GetWindowLong(window, win32con.GWL_STYLE)
        if style & (win32con.WS_MINIMIZE | win32con.WS_MAXIMIZE):
            return
        left, top, right, bottom = win32gui.GetWindowRect(window)
        monitor = win32api.MonitorFromWindow(window, win32con.MONITOR_DEFAULTTONEAREST)
        work_left, work_top, work_right, work_bottom = win32api.GetMonitorInfo(monitor)["Work"]
        spare_width = max(0, work_right - work_left - (right - left))
        spare_height = max(0, work_bottom - work_top - (bottom - top))
        if bottom_right:
            x, y = work_left + spare_width, work_top + spare_height
        else:
            x, y = work_left + spare_width // 2, work_top + spare_height // 2
        if (x, y) != (left, top):
            flags = win32con.SWP_NOSIZE | win32con.SWP_NOZORDER | win32con.SWP_NOACTIVATE
            win32gui.SetWindowPos(window, 0, x, y, 0, 0, flags)
    except pywintypes.error:
        print("Windows could not move a Lockhub window. Continuing the test.", flush=True)


def hide_windows(process, restore):
    visible = visible_windows(process)
    if any(win32gui.IsIconic(window) for window in visible):
        raise RuntimeError("Restore the minimized Lockhub windows before running the hide test.")
    visible.sort(key=lambda window: bool(win32gui.GetWindow(window, win32con.GW_OWNER)), reverse=True)
    for window in visible:
        if not win32gui.IsWindow(window) or owner(window) != process:
            continue
        if (window, process) not in restore:
            restore.append((window, process))
        win32gui.ShowWindow(window, win32con.SW_HIDE)
    if visible_windows(process):
        raise RuntimeError("A Lockhub window remained visible.")
    return visible


def saved_tiles_on_grid(grid, mapping, include_hidden=False):
    process = owner(grid)
    return [tile for tile in [grid, *child_windows(grid, include_hidden)]
            if owner(tile) == process and tile_signature(grid, tile) == mapping.get("tile")]


def wait_for_mapped_lockhub(launch_path, mapping, seconds, dismiss_no_encoder=False, auto_login=False, startup_restore=None):
    image = mapping.get("image")
    if not image:
        raise RuntimeError("This room map has no saved Lockhub executable. Capture and save the room again using the current helper.")
    existing = matching_grids(None, mapping)
    if len(existing) > 1:
        raise RuntimeError("More than one Lockhub window matches the map. Keep only the intended instance open.")
    warning = no_encoder_popup(image)
    if warning and not dismiss_no_encoder:
        raise EncoderDisconnected()
    if (startup_restore is None and existing and not warning and select_saved_floor(existing[0], mapping)
            and len(saved_tiles_on_grid(existing[0], mapping)) == 1):
        print("Using the Lockhub room grid that is already open.", flush=True)
        return
    # Include processes with no visible window so a minimized or hidden instance isn't launched again.
    if any(process_image(pid) == image for pid in win32process.EnumProcesses() if pid):
        print("Lockhub is already running. Sign in or restore the mapped room grid.", flush=True)
    else:
        launch_path = launch_path.resolve()
        extension = launch_path.suffix.casefold()
        if extension not in (".lnk", ".exe") or not launch_path.is_file():
            raise RuntimeError("Supply the path to the existing Lockhub shortcut (.lnk) or executable (.exe).")
        try:
            if extension == ".exe":
                os.startfile(str(launch_path), "open", cwd=str(launch_path.parent))
            else:
                os.startfile(str(launch_path), "open")
        except OSError as error:
            raise RuntimeError("Windows could not open the selected Lockhub path.") from error
        print("Started Lockhub. Waiting for the login and mapped room tile." if auto_login
              else "Started Lockhub. Sign in and open the mapped room grid.", flush=True)

    deadline = time.monotonic() + seconds
    reported = set()
    observed_login = None
    submitted_login = None
    hidden_startup = startup_restore is not None
    announced_hidden = False
    waiting_for_tile = False
    ready_grid = None
    parked_grid = None
    while time.monotonic() < deadline:
        startup_process = None
        if hidden_startup:
            processes = {owner(window) for window in top_windows() if process_image(owner(window)) == image}
            if len(processes) > 1:
                raise RuntimeError("More than one matching Lockhub process is running. Close the extra instance.")
            if processes:
                startup_process = processes.pop()
                if hide_windows(startup_process, startup_restore) and not announced_hidden:
                    print("Lockhub startup windows hidden.", flush=True)
                    announced_hidden = True
                if parked_grid is None:
                    grids = [window for window in top_windows(startup_process)
                             if grid_signature(window) == mapping.get("grid")]
                    if len(grids) == 1:
                        parked_grid = grids[0]
                        position_window(parked_grid, bottom_right=True)
        popup = no_encoder_popup(image, startup_process, include_hidden=hidden_startup)
        if popup:
            ready_grid = None
            observed_login = None
            dialog, ok = popup
            if not dismiss_no_encoder:
                raise EncoderDisconnected()
            if dialog not in reported:
                reported.add(dialog)
                if hidden_startup:
                    acknowledge_hidden_encoder_warning(image, popup)
                elif ok and win32gui.GetForegroundWindow() == dialog and no_encoder_popup(image) == popup:
                    print("Acknowledging Lockhub's No encoder connected warning for this UI-only test.", flush=True)
                    send(ok, win32con.BM_CLICK, 0, 0)
                else:
                    print("Lockhub is waiting at No encoder connected. Click OK to continue the UI-only test.", flush=True)
            time.sleep(0.5)
            continue
        if auto_login and submitted_login is None:
            if hidden_startup:
                matches = [controls for window in top_windows(startup_process)
                           if (controls := login_controls(image, window))] if startup_process else []
                if len(matches) > 1:
                    raise RuntimeError("More than one Lockhub login dialog matched. No credentials were submitted.")
                controls = matches[0] if matches else None
            else:
                controls = login_controls(image)
            if controls:
                ready_grid = None
                if controls == observed_login:
                    submit_login(image, controls, read_login(), hidden=hidden_startup)
                    submitted_login = controls[0]
                observed_login = controls
                time.sleep(0.5)
                continue
            observed_login = None
        grids = matching_grids(None, mapping, include_hidden=hidden_startup)
        if len(grids) > 1:
            raise RuntimeError("More than one Lockhub window matches the map. Keep only the intended instance open.")
        if (grids and select_saved_floor(grids[0], mapping, hidden_startup)
                and len(saved_tiles_on_grid(grids[0], mapping, hidden_startup)) == 1):
            if ready_grid == grids[0]:
                if submitted_login is not None:
                    print("Lockhub sign-in completed and the mapped room grid is ready.", flush=True)
                return
            ready_grid = grids[0]
        else:
            ready_grid = None
            if grids and not waiting_for_tile:
                print("Lockhub's window is open. Waiting for the saved room tile to appear.", flush=True)
                waiting_for_tile = True
        time.sleep(0.5)
    if (submitted_login is not None and win32gui.IsWindow(submitted_login)
            and process_image(owner(submitted_login)) == image):
        raise RuntimeError("Lockhub's sign-in dialog remained open after OK. Check the restored window for a sign-in message.")
    diagnose_grid(None, mapping)
    raise RuntimeError("The saved Lockhub grid did not appear. Check that login is complete and the grid size matches the map.")


def mapped_tile(process, room, path, include_hidden=False):
    mapping = saved_room(path, room)
    point = mapping.get("point")
    if not isinstance(point, list) or len(point) != 2 or not all(type(value) is int for value in point):
        raise RuntimeError("The saved room has invalid tile coordinates.")
    grids = matching_grids(process, mapping, include_hidden=include_hidden)
    if len(grids) != 1:
        diagnose_grid(process, mapping)
        raise RuntimeError("Could not find one Lockhub grid matching the saved layout. Restore its size or capture the tile again.")
    main = grids[0]
    process = owner(main)
    if not select_saved_floor(main, mapping, include_hidden):
        raise RuntimeError("Lockhub's Location sidebar was not available.")
    tile = wait_for_saved_tile(main, mapping, include_hidden)
    left, top, right, bottom = win32gui.GetClientRect(tile)
    if not (left <= point[0] < right and top <= point[1] < bottom):
        raise RuntimeError("The saved point is outside the current tile.")
    return main, tile, point, process


def wait_for_saved_tile(main, mapping, include_hidden=False):
    previous = None
    for _ in range(30):
        tiles = saved_tiles_on_grid(main, mapping, include_hidden)
        tile = tiles[0] if len(tiles) == 1 else None
        if tile is not None and tile == previous:
            return tile
        previous = tile
        time.sleep(0.1)
    raise RuntimeError("The saved tile did not settle after selecting the floor. Select that floor manually, "
                       "set room type and room state to All, and match the scroll position used when mapping.")


def foreground_grid(args):
    main = win32gui.GetForegroundWindow()
    if main and args.pid is None:
        process = owner(main)
        image = process_image(process) or ""
        name = Path(image).name
        if ("lockhub" not in image and "lockhub" not in win32gui.GetWindowText(main).casefold()
                and not (name in ("java.exe", "javaw.exe") and win32gui.GetClassName(main).startswith("SWT_"))):
            raise RuntimeError("The foreground window could not be identified as Lockhub. Retry with the Lockhub grid in front or supply its PID.")
        if not image:
            raise RuntimeError("Could not verify the Lockhub executable. Use a terminal at the same elevation.")
        args.pid = process
        print(f"Detected Lockhub PID {process}.")
    if not main or owner(main) != args.pid or is_guest_dialog(main, args.dialog_title):
        raise RuntimeError("Start with the Lockhub room grid in front and the Guest Card dialog closed.")
    if guest_dialogs(args.pid, args.dialog_title):
        raise RuntimeError("Close the existing Guest Card dialog before capturing a room.")
    return main


def pointed_tile(main, process):
    point = win32api.GetCursorPos()
    tile = win32gui.WindowFromPoint(point)
    if not tile or owner(tile) != process or root_window(tile, 2) != main:
        raise RuntimeError("The pointer is not on the Lockhub room grid.")
    local_point = win32gui.ScreenToClient(tile, point)
    left, top, right, bottom = win32gui.GetClientRect(tile)
    if not (left <= local_point[0] < right and top <= local_point[1] < bottom):
        raise RuntimeError("The pointer is outside the room control's client area.")
    return tile, local_point


def grid_points(anchors, client):
    top_left, top_right, bottom_left, bottom_right = anchors
    step_x = (top_right[0] - top_left[0]) / 9
    step_y = (bottom_left[1] - top_left[1]) / 2
    if step_x < 20 or step_y < 20:
        raise RuntimeError("The corners do not form the expected three-floor, ten-column grid.")
    if (abs(top_left[1] - top_right[1]) > step_y / 5 or abs(bottom_left[1] - bottom_right[1]) > step_y / 5
            or abs(top_left[0] - bottom_left[0]) > step_x / 5 or abs(top_right[0] - bottom_right[0]) > step_x / 5):
        raise RuntimeError("The four capture points do not line up. Keep the room grid on All and hover near each tile's center.")
    left, top, right, bottom = client
    points = {
        str((row + 2) * 100 + column + 1): [
            round((top_left[0] + bottom_left[0]) / 2 + column * step_x),
            round((top_left[1] + top_right[1]) / 2 + row * step_y),
        ]
        for row in range(3) for column in range(10)
    }
    if any(not (left <= x < right and top <= y < bottom) for x, y in points.values()):
        raise RuntimeError("A calculated room position is outside the grid. Capture the corners again.")
    return points


def verify_and_close_test_room(args, main, tile, point, room):
    if guest_dialogs(args.pid, args.dialog_title):
        raise RuntimeError("Close the open Guest Card dialog before verifying another tile.")
    click_background_control(main, tile, args.pid, point)
    dialog = wait_for_guest_dialog(args, require_foreground=False)
    verify_room(dialog_controls(dialog, args.pid), room)
    send(dialog, win32con.WM_CLOSE, 0, 0)
    for _ in range(20):
        if not win32gui.IsWindow(dialog) or not win32gui.IsWindowVisible(dialog):
            return
        time.sleep(0.1)
    raise RuntimeError("Lockhub kept the verified test dialog open. Close it manually before continuing.")


def capture_rooms_individually(args):
    for room in args.rooms:
        print(f"Within {args.delay} seconds, hover over room {room} in the visible Lockhub grid. Do not click.", flush=True)
        time.sleep(args.delay)
        main = foreground_grid(args)
        tile, point = pointed_tile(main, args.pid)
        mapping = capture_mapping(main, tile, point)
        if args.floor_aware:
            mapping["floor"] = selected_room_floor(main, room)
        if not mapping["image"]:
            raise RuntimeError("Could not read Lockhub's executable path. Run the helper at the same elevation as Lockhub.")
        verify_and_close_test_room(args, main, tile, point, room)
        save_room_map(args.map_individual_rooms, room, mapping)


def capture_hotel_grid(args):
    corners = ("201", "210", "401", "410")
    anchors = []
    grid = None
    main = None
    for room in corners:
        print(f"Hover near the center of room {room} within {args.delay} seconds. Leave the room grid on All.", flush=True)
        time.sleep(args.delay)
        current = foreground_grid(args)
        tile, point = pointed_tile(current, args.pid)
        if grid is None:
            main, grid = current, tile
            captured = capture_mapping(main, grid, point)
            if not captured["image"]:
                raise RuntimeError("Could not read the Lockhub executable path at the current elevation.")
        elif current != main or tile != grid or capture_mapping(main, grid, point)["tile"] != captured["tile"]:
            raise RuntimeError("The corner is on a different control or the grid moved. Capture the grid again.")
        anchors.append(point)
        print(f"Captured {room}.", flush=True)
    points = grid_points(anchors, captured["tile"]["client"])
    print(f"Bring the PMS browser in front within {args.cover_delay} seconds to verify the four corners.", flush=True)
    time.sleep(args.cover_delay)
    before = win32gui.GetForegroundWindow()
    if not before or owner(before) == args.pid:
        raise RuntimeError("Put the PMS browser in front before verifying the grid.")
    for room in corners:
        if grid_signature(main) != captured["grid"] or tile_signature(main, grid) != captured["tile"]:
            raise RuntimeError("The grid changed during verification. Capture it again.")
        verify_and_close_test_room(args, main, grid, points[room], room)
        print(f"Verified corner room {room}.")
    save_room_maps(args.calibrate_hotel_grid, {room: {**captured, "point": point} for room, point in points.items()})
    print("Foreground stayed the same." if win32gui.GetForegroundWindow() == before
          else "Lockhub or another window changed the foreground.")


def capture_background_tile(args):
    print(f"Within {args.delay} seconds, bring Lockhub forward and rest the pointer on room {args.room}.", flush=True)
    time.sleep(args.delay)
    main = foreground_grid(args)
    tile, local_point = pointed_tile(main, args.pid)
    bounds = win32gui.GetWindowRect(tile)
    main_bounds = win32gui.GetWindowRect(main)
    tile_class = win32gui.GetClassName(tile)
    captured = capture_mapping(main, tile, local_point)
    if args.save_room_map and not captured["image"]:
        raise RuntimeError("Windows could not read Lockhub's executable path. Run the helper at the same elevation as Lockhub and try again.")
    print(f"Tile captured. Bring the PMS browser in front within {args.cover_delay} seconds without moving or resizing Lockhub.", flush=True)
    time.sleep(args.cover_delay)
    foreground = win32gui.GetForegroundWindow()
    if not foreground or owner(foreground) == args.pid:
        raise RuntimeError("Lockhub is still in front. Cover it with the PMS browser and retry.")
    if (not win32gui.IsWindowVisible(main) or win32gui.IsIconic(main)
            or not win32gui.IsWindow(tile) or not win32gui.IsWindowVisible(tile)
            or owner(tile) != args.pid or root_window(tile, 2) != main
            or win32gui.GetClassName(tile) != tile_class or win32gui.GetWindowRect(tile) != bounds
            or win32gui.GetWindowRect(main) != main_bounds):
        raise RuntimeError("The captured Lockhub layout changed. Start again from the room grid.")
    click_background_control(main, tile, args.pid, local_point)
    return foreground, captured


def prepare_saved_room(args, startup_restore=None):
    if args.launch_path:
        wait_for_mapped_lockhub(args.launch_path, saved_room(args.room_map, args.room), args.login_wait,
                               args.dismiss_no_encoder, args.auto_login, startup_restore)
    cover_test = not args.issue_test_card and not args.hide_on_login and startup_restore is None
    if cover_test:
        print(f"Bring the PMS browser in front within {args.delay} seconds.", flush=True)
        time.sleep(args.delay)
    before = win32gui.GetForegroundWindow()
    mapping = saved_room(args.room_map, args.room)
    if no_encoder_popup(mapping.get("image"), args.pid, include_hidden=startup_restore is not None):
        raise EncoderDisconnected()
    main, tile, point, process = mapped_tile(args.pid, args.room, args.room_map, include_hidden=startup_restore is not None)
    if cover_test and (not before or owner(before) == process):
        raise RuntimeError("Put the PMS browser in front before running the saved-room test.")
    if args.pid is None:
        args.pid = process
        print(f"Detected Lockhub PID {process} from the saved map.", flush=True)
    if guest_dialogs(process, args.dialog_title):
        raise RuntimeError("Close the existing Guest Card dialog before opening the mapped room.")
    return before, main, tile, point


def test_hidden_room(args):
    restore = []
    try:
        before, main, tile, point = prepare_saved_room(args, restore if args.hide_before_login else None)
        existing = set(top_windows(args.pid))
        original_windows = set(hide_windows(args.pid, restore))
        if (main, args.pid) not in restore:
            restore.append((main, args.pid))
        original_windows.update(window for window, process in restore if process == args.pid)
        position_window(main, bottom_right=True)
        print("Lockhub windows hidden. Testing the saved room.", flush=True)
        if args.hide_on_login or args.hide_before_login:
            before = win32gui.GetForegroundWindow()
        click_background_control(main, tile, args.pid, point)
        dialog = None
        for _ in range(30):
            if no_encoder_popup(process=args.pid, include_hidden=args.hide_before_login):
                raise EncoderDisconnected()
            candidates = [window for window in top_windows(args.pid) if window not in existing
                          and is_guest_dialog(window, args.dialog_title, include_hidden=True)]
            if len(candidates) == 1:
                dialog = candidates[0]
                break
            time.sleep(0.2)
        if dialog is None:
            raise RuntimeError("The hidden room click did not produce a new, identifiable Guest Card dialog.")
        # Restore the test dialog after its owner, even if verification or editing fails.
        restore.insert(0, (dialog, args.pid))
        if any(win32gui.IsWindowVisible(window) for window in original_windows):
            raise RuntimeError("Lockhub showed one of its original windows after the click. No guest name was entered.")
        showed = win32gui.IsWindowVisible(dialog)
        print(f"New Guest Card dialog was {'visible' if showed else 'hidden'} when found.", flush=True)
        if showed:
            win32gui.ShowWindow(dialog, win32con.SW_HIDE)
        if win32gui.IsWindowVisible(dialog):
            raise RuntimeError("The Guest Card dialog could not be hidden before writing.")
        fill_guest_name(dialog, args.pid, args.room, args.guest_name, include_hidden=True)
        print("Foreground stayed the same." if win32gui.GetForegroundWindow() == before
              else "Lockhub or another window changed the foreground.")
        print(f"Keeping Lockhub hidden for {args.hide_seconds} seconds before restoring it.", flush=True)
        time.sleep(args.hide_seconds)
    finally:
        for window, process in reversed(restore):
            if win32gui.IsWindow(window) and owner(window) == process:
                position_window(window)
                win32gui.ShowWindow(window, win32con.SW_SHOWNA)
        if restore:
            print("Restored the Lockhub windows.")


def open_guest_dialog(args):
    if args.background_window or args.capture_background_tile or args.room_map:
        captured = None
        if args.capture_background_tile:
            before, captured = capture_background_tile(args)
        elif args.room_map:
            before, main, tile, point = prepare_saved_room(args)
            if args.issue_test_card:
                print(f"Opening the mapped Guest Card form for room {args.room}.", flush=True)
            click_background_control(main, tile, args.pid, point)
        else:
            if is_guest_dialog(args.background_window, args.dialog_title):
                raise RuntimeError("Use the room-grid window handle, not the Guest Card dialog handle.")
            before = win32gui.GetForegroundWindow()
            click_background_room(args.background_window, args.pid, args.room)
        dialog = wait_for_guest_dialog(args, require_foreground=False)
        print("Foreground stayed the same." if win32gui.GetForegroundWindow() == before
              else "Lockhub or another window changed the foreground.", flush=True)
        return dialog, captured

    print(f"Show the Lockhub room grid within {args.delay} seconds.", flush=True)
    if args.point_at_room:
        print(f"Rest the pointer on the tile for empty room {args.room} without clicking.", flush=True)
    time.sleep(args.delay)
    main = win32gui.GetForegroundWindow()
    if not main or owner(main) != args.pid or is_guest_dialog(main, args.dialog_title):
        raise RuntimeError("Keep the Lockhub room grid in the foreground, with the Guest Card dialog closed.")
    if args.point_at_room:
        point = win32api.GetCursorPos()
    else:
        left, top, right, bottom = win32gui.GetWindowRect(room_tile(main, args.pid, args.room))
        point = (left + right) // 2, (top + bottom) // 2
    win32api.SetCursorPos(point)
    for _ in range(2):
        target = win32gui.WindowFromPoint(win32api.GetCursorPos())
        if (not target or owner(target) != args.pid or root_window(target, 2) != main
                or win32gui.GetForegroundWindow() != main or win32api.GetCursorPos() != point):
            raise RuntimeError("The room tile is covered or the pointer moved. No further clicks were sent.")
        win32api.mouse_event(win32con.MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        win32api.mouse_event(win32con.MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        time.sleep(0.06)

    return wait_for_guest_dialog(args, require_foreground=True), None


def wait_for_guest_dialog(args, require_foreground):
    for _ in range(30):
        if no_encoder_popup(process=args.pid):
            raise EncoderDisconnected()
        dialogs = guest_dialogs(args.pid, args.dialog_title)
        if len(dialogs) == 1 and (not require_foreground or win32gui.GetForegroundWindow() == dialogs[0]):
            return dialogs[0]
        time.sleep(0.2)
    raise RuntimeError("Could not identify the Guest Card dialog. Check its exact title and the selected tile.")


def dialog_controls(dialog, process, include_hidden=False):
    controls = {"rooms": [], "edits": [], "guest_anchors": []}
    for child in child_windows(dialog, include_hidden):
        if owner(child) != process:
            continue
        cls = win32gui.GetClassName(child)
        if cls == "Edit":
            style = win32gui.GetWindowLong(child, win32con.GWL_STYLE)
            if style & win32con.ES_PASSWORD:
                continue
            if style & win32con.ES_READONLY or not win32gui.IsWindowEnabled(child):
                controls["rooms"].append(child)
            else:
                controls["edits"].append(child)
        elif cls in ("Static", "Button") or cls.startswith("SWT_"):
            text = read_text(child).casefold().replace("&", "").rstrip(":.… ")
            if text in ("guest name", "connect groups"):
                controls["guest_anchors"].append((child, text))
    return controls


def guest_name_field(controls):
    matches = set()
    for anchor, text in controls["guest_anchors"]:
        left, top, right, bottom = win32gui.GetWindowRect(anchor)
        height = max(bottom - top, 1)
        for edit in controls["edits"]:
            x1, y1, x2, y2 = win32gui.GetWindowRect(edit)
            if text == "guest name":
                if abs(x1 - left) <= height and y1 >= top and y1 - bottom <= height:
                    matches.add(edit)
            elif x2 <= left and left - x2 <= height and abs((y1 + y2) - (top + bottom)) <= height:
                matches.add(edit)
    if len(matches) != 1:
        raise RuntimeError("Could not identify one text input next to Guest Name or Connect Groups.")
    return matches.pop()


def verify_room(controls, room):
    matching = [child for child in controls["rooms"] if room_label(read_text(child), room)]
    if len(matching) != 1:
        raise RuntimeError(f"Could not verify room {room} in the dialog's read-only fields. No name was entered.")
    return matching[0]


def date_time_picker_pair(dialog, process):
    dates, times = [], []
    for control in child_windows(dialog):
        if (owner(control) != process or win32gui.GetClassName(control) != "SysDateTimePick32"
                or not win32gui.IsWindowEnabled(control)):
            continue
        style = win32gui.GetWindowLong(control, win32con.GWL_STYLE)
        # Windows encodes the picker format in the low four style bits.
        (times if style & 0x000C == 0x0008 else dates).append(control)
    if len(dates) != 1 or len(times) != 1:
        raise RuntimeError("Expected one enabled End Date picker and one enabled time picker. Keep the Guest Card form in standard date mode.")
    return dates[0], times[0]


def expiry_controls(dialog, process):
    try:
        from pywinauto.controls.common_controls import DateTimePickerWrapper
        from pywinauto.win32_element_info import HwndElementInfo
    except ImportError as error:
        raise RuntimeError("Install pywinauto==0.6.9 in the Lockhub test environment before running the expiry test.") from error

    date_handle, time_handle = date_time_picker_pair(dialog, process)
    return DateTimePickerWrapper(HwndElementInfo(date_handle)), DateTimePickerWrapper(HwndElementInfo(time_handle))


def set_test_expiry(dialog, process, expiry):
    date_control, time_control = expiry_controls(dialog, process)
    date_before = date_control.get_time()
    time_control.get_time()  # Verify both controls can be read before changing either one.

    date_control.set_time(year=expiry.year, month=expiry.month, day=expiry.day,
                          day_of_week=(expiry.weekday() + 1) % 7,
                          hour=date_before.wHour, minute=date_before.wMinute,
                          second=date_before.wSecond, milliseconds=date_before.wMilliseconds)
    time_before = time_control.get_time()
    time_control.set_time(year=time_before.wYear, month=time_before.wMonth, day=time_before.wDay,
                          day_of_week=time_before.wDayOfWeek,
                          hour=expiry.hour, minute=expiry.minute, second=0, milliseconds=0)
    verify_expiry(date_control, time_control, expiry)
    print(f"PASS: Date and time controls read back {expiry:%Y-%m-%d %H:%M:%S} Cebu.", flush=True)


def verify_expiry(date_control, time_control, expiry):
    actual_date, actual_time = date_control.get_time(), time_control.get_time()
    actual = (actual_date.wYear, actual_date.wMonth, actual_date.wDay,
              actual_time.wHour, actual_time.wMinute, actual_time.wSecond)
    expected = (expiry.year, expiry.month, expiry.day, expiry.hour, expiry.minute, 0)
    if actual != expected:
        raise RuntimeError("Lockhub's date/time controls did not return the requested expiry. Review the open form and close it without issuing a card.")


def fill_guest_name(dialog, process, room, guest_name, include_hidden=False, expiry=None):
    if no_encoder_popup(process=process):
        raise EncoderDisconnected()
    controls = dialog_controls(dialog, process, include_hidden)
    room_field = verify_room(controls, room)
    field = guest_name_field(controls)
    if read_text(field):
        raise RuntimeError("Guest Name already contains text. Open a fresh Guest Card dialog.")
    if expiry is not None:
        set_test_expiry(dialog, process, expiry)
    if (not room_label(read_text(room_field), room) or owner(field) != process
            or root_window(field, 2) != dialog or not win32gui.IsWindowEnabled(field)
            or win32gui.GetWindowLong(field, win32con.GWL_STYLE) & (win32con.ES_PASSWORD | win32con.ES_READONLY)
            or read_text(field)):
        raise RuntimeError("The room or guest field changed before writing.")
    if not message(field, win32con.WM_SETTEXT, 0, ctypes.create_unicode_buffer(guest_name)):
        raise RuntimeError("Lockhub rejected the guest name.")
    if read_text(field) != guest_name:
        raise RuntimeError("Lockhub did not read back the guest name. Review the open form.")
    print(f"PASS: Verified room {room} and left the test guest name visible.", flush=True)


def named_buttons(dialog, process, label):
    return [child for child in child_windows(dialog) if owner(child) == process
            and win32gui.GetClassName(child) == "Button" and win32gui.IsWindowEnabled(child)
            and read_text(child).replace("&", "").rstrip(".… ").casefold() == label]


def verify_card_form(dialog, args, expiry):
    if not win32gui.IsWindow(dialog) or owner(dialog) != args.pid or not win32gui.IsWindowEnabled(dialog):
        raise RuntimeError("The original Guest Card form is no longer ready.")
    controls = dialog_controls(dialog, args.pid)
    verify_room(controls, args.room)
    if not any(read_text(field).casefold() in {"vacant clean", "vacant dirty", "occupied"} for field in controls["rooms"]):
        raise RuntimeError("The test room must show Vacant Clean, Vacant Dirty, or Occupied in Lockhub.")
    if read_text(guest_name_field(controls)) != args.guest_name:
        raise RuntimeError("The test guest name changed.")
    if expiry <= cebu_now():
        raise RuntimeError("The test expiry has already passed.")
    verify_expiry(*expiry_controls(dialog, args.pid), expiry)
    substitute = named_buttons(dialog, args.pid, "substitute")
    if len(substitute) != 1:
        raise RuntimeError("Could not identify the Substitute checkbox.")
    checkbox = substitute[0]
    if send(checkbox, win32con.BM_GETCHECK, 0, 0) != win32con.BST_UNCHECKED:
        send(checkbox, win32con.BM_SETCHECK, win32con.BST_UNCHECKED, 0)
        if send(checkbox, win32con.BM_GETCHECK, 0, 0) != win32con.BST_UNCHECKED:
            raise RuntimeError("Lockhub did not clear Substitute. The Make button was left untouched.")
    print("Verified Substitute is unchecked.", flush=True)
    buttons = named_buttons(dialog, args.pid, "make")
    if len(buttons) != 1:
        raise RuntimeError("Expected one enabled Make button in the verified Guest Card form.")
    return buttons[0]


def cebu_now():
    return datetime.now(timezone(timedelta(hours=8))).replace(tzinfo=None)


def card_result(process, existing, recycle_dialog=None):
    deadline = time.monotonic() + 15
    confirmed_recycle = False
    while time.monotonic() < deadline:
        new = set(visible_windows(process)) - existing
        if len(new) == 1:
            popup = next(iter(new))
            labels = [win32gui.GetWindowText(popup)] + [
                read_text(child) for child in child_windows(popup) if owner(child) == process
                and (win32gui.GetClassName(child) == "Static" or win32gui.GetClassName(child).startswith("SWT_"))
            ]
            labels = {label.strip().casefold().rstrip(".!") for label in labels}
            if labels & ENCODER_DISCONNECTED_MESSAGES:
                raise EncoderDisconnected()
            if (recycle_dialog and not confirmed_recycle and "are you sure to recycle this card?" in labels
                    and (win32gui.GetWindow(popup, win32con.GW_OWNER) == recycle_dialog
                         or not win32gui.IsWindowEnabled(recycle_dialog))):
                yes = named_buttons(popup, process, "yes")
                no = named_buttons(popup, process, "no")
                if len(yes) == len(no) == 1:
                    post_button_click(popup, yes[0])
                    confirmed_recycle = True
                    deadline = time.monotonic() + 15
                    print("Confirmed Recycle in Lockhub. Waiting for the encoder result.", flush=True)
            matches = labels & {"operation success", "encoder failed"}
            if recycle_dialog and "write server failure" in labels:
                matches.add("write server failure")
            if len(matches) == 1:
                result = matches.pop()
                buttons = named_buttons(popup, process, "ok")
                if result == "operation success":
                    return result, popup, buttons[0] if len(buttons) == 1 else None
                if len(buttons) == 1:
                    return result, popup, buttons[0]
        time.sleep(0.15)
    raise CardIssueUnknown("No recognized card result appeared within 15 seconds. Check Lockhub's issuance history before retrying.")


def issue_test_card(dialog, args, expiry):
    existing = set(visible_windows(args.pid))
    max_attempts = 3
    for attempt in range(1, max_attempts + 1):
        if set(visible_windows(args.pid)) != existing:
            raise RuntimeError("The open Lockhub windows changed. Review the Guest Card form before trying again.")
        button = verify_card_form(dialog, args, expiry)
        try:
            print(f"Sending Make request {attempt} of {max_attempts}. Leave the card on the encoder.", flush=True)
            post_button_click(dialog, button)
            result, popup, ok = card_result(args.pid, existing)
        except (CardIssueUnknown, EncoderDisconnected):
            raise
        except KeyboardInterrupt as error:
            raise CardIssueUnknown("Interrupted while waiting for the card result. Check Lockhub's issuance history before retrying.") from error
        except (RuntimeError, pywintypes.error) as error:
            raise CardIssueUnknown("Could not confirm the Make result. Check Lockhub's issuance history before retrying.") from error
        if result == "operation success":
            print("CARD_ISSUED: Lockhub reported Operation success.", flush=True)
            acknowledge_card_success(popup, ok)
            return popup
        if attempt == max_attempts:
            raise CardEncoderFailed(f"Lockhub reported Encoder failed on all {max_attempts} attempts. "
                                    "Check that the encoder is connected and the spare card is seated correctly.")

        print(f"Lockhub reported Encoder failed. Acknowledging it before attempt {attempt + 1}.", flush=True)
        post_button_click(popup, ok)
        deadline = time.monotonic() + 5
        while win32gui.IsWindowVisible(popup) or not win32gui.IsWindowEnabled(dialog):
            if time.monotonic() >= deadline:
                raise CardEncoderFailed("The encoder failure dialog did not clear. No further Make request was sent.")
            time.sleep(0.15)


def acknowledge_card_success(popup, ok):
    try:
        if ok and win32gui.IsWindowVisible(popup):
            post_button_click(popup, ok)
            deadline = time.monotonic() + 2
            while win32gui.IsWindowVisible(popup) and time.monotonic() < deadline:
                time.sleep(0.15)
    except (RuntimeError, pywintypes.error):
        print("Clear the success popup in Lockhub.", flush=True)
        return
    if win32gui.IsWindowVisible(popup):
        print("Clear the success popup in Lockhub.", flush=True)


def verified_recycle_button(dialog, args):
    buttons = named_buttons(dialog, args.pid, "recycle")
    if len(buttons) != 1:
        return None
    values = []
    for child in child_windows(dialog):
        if owner(child) != args.pid:
            continue
        cls = win32gui.GetClassName(child)
        if cls in {"Edit", "Static", "ComboBox"} or cls.startswith("SWT_"):
            values.append(read_text(child))
    available_position = rf"Building[\w.-]+\s+Room\s*{re.escape(args.room)}"
    room_matches = any(room_label(value, args.room) or re.fullmatch(available_position, value, re.IGNORECASE)
                       for value in values)
    if args.guest_name in values and room_matches:
        return buttons[0]
    return None


def recycle_test_card(guest_dialog, issue_popup, args):
    print("Recycling the issued spare card in 10 seconds. Leave it on the encoder.", flush=True)
    time.sleep(10)
    if win32gui.IsWindowVisible(issue_popup):
        raise CardRecycleError("The issuance popup is still open. Review it before recycling the spare card.")
    if win32gui.IsWindowVisible(guest_dialog):
        if owner(guest_dialog) != args.pid or not win32gui.IsWindowEnabled(guest_dialog):
            raise CardRecycleError("The original Guest Card form is unavailable. Review Lockhub before recycling.")
        verify_room(dialog_controls(guest_dialog, args.pid), args.room)
        send(guest_dialog, win32con.WM_CLOSE, 0, 0)

    mapping = saved_room(args.room_map, args.room)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        grids = matching_grids(args.pid, mapping)
        if len(grids) == 1 and not win32gui.IsWindowVisible(guest_dialog):
            break
        time.sleep(0.15)
    else:
        raise CardRecycleError("The Lockhub room grid did not return after issuance.")
    query = named_buttons(grids[0], args.pid, "query/recycle card")
    if len(query) != 1:
        raise CardRecycleError("Could not identify the Query/Recycle Card button.")
    existing = set(visible_windows(args.pid))
    post_button_click(grids[0], query[0])

    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        new = set(visible_windows(args.pid)) - existing
        if len(new) == 1:
            dialog = next(iter(new))
            button = verified_recycle_button(dialog, args)
            if button is not None:
                break
        time.sleep(0.15)
    else:
        raise CardRecycleError("Could not verify the test holder and room in the card reader form. Review the open Lockhub window.")

    recycle_verified_card(dialog, grids[0], args)


def recycle_verified_card(dialog, grid, args):
    existing = set(visible_windows(args.pid))
    max_attempts = 3
    for attempt in range(1, max_attempts + 1):
        if not win32gui.IsWindowVisible(dialog) or set(visible_windows(args.pid)) != existing:
            raise CardRecycleError("The recycle form changed. Query the spare card before retrying.")
        button = verified_recycle_button(dialog, args)
        if button is None:
            raise CardRecycleError("Could not reverify the test card. Review the recycle form before retrying.")
        print(f"Verified the spare card for room {args.room} and holder {args.guest_name}. "
              f"Sending Recycle request {attempt} of {max_attempts}.", flush=True)
        try:
            post_button_click(dialog, button)
            result, popup, ok = card_result(args.pid, existing, recycle_dialog=dialog)
        except EncoderDisconnected as error:
            raise CardRecycleError(str(error)) from error
        except (RuntimeError, pywintypes.error, KeyboardInterrupt) as error:
            raise CardRecycleError("The recycle result is unknown. Query the spare card before attempting another recycle.") from error
        if result == "operation success":
            print("CARD_RECYCLED: Lockhub reported Operation success.", flush=True)
            acknowledge_card_success(popup, ok)
            close_recycle_form(dialog, popup, grid, args.pid)
            return
        if result != "write server failure":
            raise CardRecycleError("Lockhub reported an encoder failure during recycle. Query the spare card before retrying.")
        if attempt == max_attempts:
            raise CardRecycleError(f"Lockhub reported Write server failure on all {max_attempts} attempts. Query the spare card before retrying.")

        print(f"Lockhub reported Write server failure. Acknowledging it before recycle attempt {attempt + 1}.", flush=True)
        post_button_click(popup, ok)
        deadline = time.monotonic() + 5
        while win32gui.IsWindowVisible(popup) or not win32gui.IsWindowEnabled(dialog):
            if time.monotonic() >= deadline:
                raise CardRecycleError("The write failure popup did not clear. No further Recycle request was sent.")
            time.sleep(0.15)


def close_recycle_form(dialog, popup, grid, process):
    try:
        if win32gui.IsWindowVisible(popup):
            return
        if win32gui.IsWindowVisible(dialog):
            close = named_buttons(dialog, process, "close")
            if len(close) != 1:
                raise RuntimeError("Could not identify the recycle form's Close button.")
            post_button_click(dialog, close[0])
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if not win32gui.IsWindowVisible(dialog) and win32gui.IsWindowEnabled(grid):
                print("Returned to the Lockhub room grid.", flush=True)
                return
            time.sleep(0.15)
    except (RuntimeError, pywintypes.error):
        pass
    print("Card recycled. Close the recycle form in Lockhub.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", nargs="?", help="Lockhub PID or 'auto' for room capture and saved maps")
    parser.add_argument("room", nargs="?", help="Number of an empty test room, or a comma-separated list for individual mapping")
    parser.add_argument("--guest-name", default="PMS UI Test")
    parser.add_argument("--dialog-title", help="Optional exact Lockhub window caption")
    parser.add_argument("--delay", type=int, default=15, choices=range(3, 61))
    parser.add_argument("--cover-delay", type=int, default=15, choices=range(3, 31))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--point-at-room", action="store_true", help="Use the tile under the pointer after the countdown")
    mode.add_argument("--open-dialog", action="store_true", help="Verify the room in an already-open dialog")
    mode.add_argument("--background-window", type=int, help="Room-grid window handle for the native background test")
    mode.add_argument("--capture-background-tile", action="store_true", help="Capture the pointed tile, then send the click with the PMS in front")
    mode.add_argument("--room-map", type=Path, help="Open a room from a previously verified map")
    mode.add_argument("--calibrate-hotel-grid", type=Path, help="Verify four corner rooms and save the 30-room grid")
    mode.add_argument("--map-individual-rooms", type=Path, help="Capture and verify each room in the comma-separated list")
    parser.add_argument("--floor-aware", action="store_true", help="Save the selected floor filter along with each captured room")
    parser.add_argument("--save-room-map", type=Path, help="Save a successful captured-tile test to this file")
    parser.add_argument("--launch-path", "--launch-shortcut", type=Path,
                        help="Open this Lockhub .lnk or .exe if the app is not running")
    parser.add_argument("--login-wait", type=int, default=90, help="Seconds to wait for the room grid when launching")
    parser.add_argument("--dismiss-no-encoder", action="store_true",
                        help="Allow acknowledging the exact missing-encoder startup warning in a UI-only test")
    parser.add_argument("--store-login", action="store_true", help="Interactively save a local Lockhub login")
    parser.add_argument("--auto-login", action="store_true", help="Submit the saved login once if Lockhub prompts")
    parser.add_argument("--hide-test", action="store_true", help="Temporarily hide Lockhub during a saved-room test")
    parser.add_argument("--hide-on-login", action="store_true", help="Hide immediately when the saved grid appears after launch or sign-in")
    parser.add_argument("--hide-before-login", action="store_true",
                        help="Hide Lockhub during startup and attempt automatic sign-in while hidden")
    parser.add_argument("--hide-seconds", type=int, default=0, help="Seconds to remain hidden after a successful test (default: 0)")
    parser.add_argument("--local-visual-test", action="store_true",
                        help="Launch the local pilot, automatically sign in while hidden, and restore five seconds after filling the room")
    parser.add_argument("--diagnose-grid", action="store_true", help="Compare the current Lockhub window with the saved grid without opening a room")
    parser.add_argument("--expiry", help="Test the form's Cebu expiry, in YYYY-MM-DDTHH:MM format")
    parser.add_argument("--issue-test-card", action="store_true", help="Issue the spare card already on the encoder for a mapped test room")
    parser.add_argument("--recycle-after-test", action="store_true", help="Recycle the verified test card ten seconds after issuance")
    args = parser.parse_args()
    if args.store_login:
        if args.pid is not None or args.room is not None:
            parser.error("Run --store-login without a PID or room.")
        try:
            store_login()
        except (RuntimeError, pywintypes.error) as error:
            parser.exit(1, f"Could not save the Lockhub login: {error}\n")
        return
    if args.pid is None or args.room is None:
        parser.error("Enter a Lockhub PID or 'auto' and a room number.")
    if args.local_visual_test:
        if args.pid.casefold() != "auto" or not args.room_map:
            parser.error("--local-visual-test requires 'auto' and --room-map.")
        args.launch_path = args.launch_path or Path(r"C:\Program Files\8\LockHub.exe")
        args.auto_login = True
        args.dismiss_no_encoder = True
        args.hide_before_login = True
        args.hide_seconds = args.hide_seconds or 5
    if args.pid.casefold() == "auto":
        if not (args.capture_background_tile or args.room_map or args.calibrate_hotel_grid or args.map_individual_rooms):
            parser.error("Use 'auto' with room capture, hotel grid calibration, or a saved map.")
        args.pid = None
    elif args.pid.isdecimal() and 0 < int(args.pid) <= 4294967295:
        args.pid = int(args.pid)
    else:
        parser.error("Enter a valid Lockhub PID or 'auto'.")
    args.guest_name = args.guest_name.strip()
    args.rooms = args.room.split(",") if args.map_individual_rooms else [args.room]
    if not all(re.fullmatch(r"[0-9]{1,8}", room) for room in args.rooms) or not args.guest_name or len(args.guest_name) > 80 or "\0" in args.guest_name:
        parser.error("Enter a numeric room and a test name up to 80 characters.")
    if len(set(args.rooms)) != len(args.rooms):
        parser.error("Enter each room only once in the mapping list.")
    if args.floor_aware and (not args.map_individual_rooms or any(
            not re.fullmatch(r"[234](?:0[1-9]|10)", room) for room in args.rooms)):
        parser.error("--floor-aware requires --map-individual-rooms and room numbers from floors 2–4.")
    if args.save_room_map and not args.capture_background_tile:
        parser.error("--save-room-map requires --capture-background-tile.")
    if args.launch_path and (args.pid is not None or not args.room_map):
        parser.error("--launch-path requires 'auto' and --room-map.")
    if args.dismiss_no_encoder and not args.launch_path:
        parser.error("--dismiss-no-encoder requires --launch-path.")
    if args.auto_login and not args.launch_path:
        parser.error("--auto-login requires --launch-path.")
    if args.hide_on_login:
        if not args.launch_path:
            parser.error("--hide-on-login requires --launch-path.")
        args.hide_test = True
    if args.hide_before_login:
        if not args.launch_path or not args.auto_login or args.hide_on_login:
            parser.error("--hide-before-login requires --launch-path and --auto-login. Use only one startup hide mode.")
        args.hide_test = True
    if args.hide_test and not args.room_map:
        parser.error("--hide-test requires --room-map.")
    if args.diagnose_grid and (not args.room_map or args.launch_path or args.hide_test or args.expiry):
        parser.error("--diagnose-grid needs --room-map without launch, hide or expiry options.")
    expiry = None
    if args.expiry:
        if args.hide_test or args.map_individual_rooms or args.calibrate_hotel_grid:
            parser.error("Use --expiry on a visible or covered Guest Card form, outside room mapping.")
        try:
            expiry = datetime.strptime(args.expiry, "%Y-%m-%dT%H:%M")
            if expiry.strftime("%Y-%m-%dT%H:%M") != args.expiry:
                raise ValueError()
        except ValueError:
            parser.error("Enter a valid Cebu expiry in YYYY-MM-DDTHH:MM format.")
        if expiry <= cebu_now():
            parser.error("The test expiry must be in the future in Cebu time.")
    if args.issue_test_card and (not args.room_map or expiry is None or args.hide_test
                                or args.dismiss_no_encoder or args.diagnose_grid):
        parser.error("--issue-test-card requires --room-map, a future --expiry, and a visible Guest Card form with the encoder connected.")
    if args.recycle_after_test:
        if not args.issue_test_card:
            parser.error("--recycle-after-test requires --issue-test-card.")
        args.guest_name = args.guest_name[:71] + "-" + uuid4().hex[:8]
    if not 0 <= args.hide_seconds <= 120:
        parser.error("--hide-seconds must be between 0 and 120 seconds.")
    if not 10 <= args.login_wait <= 300:
        parser.error("--login-wait must be between 10 and 300 seconds.")
    try:
        if args.diagnose_grid:
            diagnose_grid(args.pid, saved_room(args.room_map, args.room))
            return
        if args.map_individual_rooms:
            capture_rooms_individually(args)
            return
        if args.calibrate_hotel_grid:
            capture_hotel_grid(args)
            return
        if args.hide_test:
            test_hidden_room(args)
            return
        if args.issue_test_card:
            print(f"Issuing the spare card on the encoder for room {args.room}, expiring {expiry:%Y-%m-%d %H:%M} Cebu.", flush=True)
        captured = None
        dialogs = guest_dialogs(args.pid, args.dialog_title) if args.pid is not None else []
        if args.open_dialog:
            if len(dialogs) != 1:
                raise RuntimeError("Open exactly one Guest Card dialog and check its window caption.")
            dialog = dialogs[0]
        else:
            if dialogs:
                raise RuntimeError("Close the existing Guest Card dialog before starting the room grid test.")
            dialog, captured = open_guest_dialog(args)
        fill_guest_name(dialog, args.pid, args.room, args.guest_name, expiry=expiry)
        if args.issue_test_card:
            issue_popup = issue_test_card(dialog, args, expiry)
            if args.recycle_after_test:
                try:
                    recycle_test_card(dialog, issue_popup, args)
                except (RuntimeError, pywintypes.error) as error:
                    parser.exit(6, f"CARD_RECYCLE_INCOMPLETE: Card issuance succeeded. {error}\n")
        if args.save_room_map:
            save_room_map(args.save_room_map, args.room, captured)
    except EncoderDisconnected as error:
        parser.exit(3, f"ENCODER_DISCONNECTED: {error}\n")
    except CardEncoderFailed as error:
        parser.exit(4, f"ENCODER_FAILED: {error}\n")
    except CardIssueUnknown as error:
        parser.exit(5, f"CARD_ISSUE_UNKNOWN: {error}\n")
    except (RuntimeError, win32gui.error) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    with console_without_quick_edit():
        main()
