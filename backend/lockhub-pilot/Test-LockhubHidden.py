"""Temporarily hide selected Lockhub windows and restore them automatically."""

import argparse
import time

import win32con
import win32gui
import win32process


def belongs_to_process(handle: int, process_id: int) -> bool:
    if not win32gui.IsWindow(handle):
        return False
    _, owner = win32process.GetWindowThreadProcessId(handle)
    return owner == process_id


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pid", type=int, help="Lockhub PID from Task Manager")
    parser.add_argument("windows", nargs="+", type=int, help="Window handles from the PowerShell inspection")
    parser.add_argument("--delay", type=int, choices=range(0, 31), default=0)
    parser.add_argument("--seconds", type=int, choices=range(5, 46), default=20)
    args = parser.parse_args()

    handles = list(dict.fromkeys(args.windows))
    if not all(belongs_to_process(handle, args.pid) for handle in handles):
        parser.error("Every window must belong to the selected Lockhub process. Inspect the windows again.")
    print(f"Hiding the selected Lockhub windows in {args.delay}s for up to {args.seconds}s.", flush=True)
    time.sleep(args.delay)

    for handle in handles:
        if not belongs_to_process(handle, args.pid) or not win32gui.IsWindowVisible(handle):
            parser.error("A selected window was closed or hidden. Restore Lockhub and inspect the windows again.")
        if win32gui.IsIconic(handle):
            parser.error("Restore the minimized window before running the hide test.")
    # Hide owned dialogs first so hiding their owner cannot change the order of the test.
    handles.sort(key=lambda handle: bool(win32gui.GetWindow(handle, win32con.GW_OWNER)), reverse=True)

    hidden = []
    try:
        for handle in handles:
            if not belongs_to_process(handle, args.pid):
                parser.error("A selected window changed before the test.")
            # Track it before changing visibility so interruption also triggers restoration.
            hidden.append(handle)
            win32gui.ShowWindow(handle, win32con.SW_HIDE)

        if any(win32gui.IsWindowVisible(handle) for handle in hidden):
            raise RuntimeError("At least one selected Lockhub window remained visible.")
        print("Selected Lockhub windows are hidden. Run the hidden-state inspection now.", flush=True)
        time.sleep(args.seconds)
    finally:
        for handle in reversed(hidden):
            if belongs_to_process(handle, args.pid):
                win32gui.ShowWindow(handle, win32con.SW_SHOWNA)
        if hidden:
            print("Requested restoration of the selected Lockhub windows.", flush=True)


if __name__ == "__main__":
    main()
