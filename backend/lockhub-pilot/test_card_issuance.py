"""Exercise the card pilot without opening Lockhub or using an encoder."""

from contextlib import redirect_stdout
from datetime import datetime
import io
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, call


class CardIssuanceTest(unittest.TestCase):
    def setUp(self):
        self.pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        self.issue = self.pilot["issue_test_card"]
        self.args = SimpleNamespace(pid=42, room="208")
        self.expiry = datetime(2030, 1, 1, 12)
        self.click = Mock()
        self.verify = Mock(return_value=3)
        self.result = Mock()
        self.windows = Mock(return_value=[1, 2])
        self.gui = SimpleNamespace(
            IsWindowVisible=Mock(return_value=False),
            IsWindowEnabled=Mock(return_value=True),
        )
        self.clock = Mock()
        self.clock.monotonic.return_value = 0
        self.issue.__globals__.update(
            post_button_click=self.click,
            verify_card_form=self.verify,
            card_result=self.result,
            visible_windows=self.windows,
            win32gui=self.gui,
            time=self.clock,
        )

    def issue_card(self):
        with redirect_stdout(io.StringIO()) as output:
            self.issue(2, self.args, self.expiry)
        return output.getvalue()

    def test_success_sends_one_make_and_acknowledges_ok(self):
        self.result.return_value = ("operation success", 4, 5)
        self.gui.IsWindowVisible.side_effect = [True, False, False]
        self.assertIn("CARD_ISSUED", self.issue_card())
        self.assertEqual(self.click.call_args_list, [call(2, 3), call(4, 5)])

    def test_explicit_failure_is_acknowledged_and_reverified_before_retry(self):
        self.result.side_effect = [("encoder failed", 4, 5), ("operation success", 4, None)]
        self.assertIn("CARD_ISSUED", self.issue_card())
        self.assertEqual(self.click.call_args_list, [call(2, 3), call(4, 5), call(2, 3)])
        self.assertEqual(self.verify.call_args_list, [call(2, self.args, self.expiry)] * 2)

    def test_third_failure_stops(self):
        self.result.return_value = ("encoder failed", 4, 5)
        with self.assertRaisesRegex(self.pilot["CardEncoderFailed"], "all 3 attempts"):
            self.issue_card()
        self.assertEqual(self.click.call_args_list, [call(2, 3), call(4, 5), call(2, 3), call(4, 5), call(2, 3)])

    def test_third_attempt_can_succeed(self):
        self.result.side_effect = [("encoder failed", 4, 5)] * 2 + [("operation success", 4, None)]
        output = self.issue_card()
        self.assertIn("Sending Make request 3 of 3", output)
        self.assertIn("CARD_ISSUED", output)
        self.assertEqual(self.verify.call_count, 3)
        self.assertEqual(self.result.call_count, 3)

    def test_disconnected_encoder_stops_without_retry(self):
        self.result.side_effect = self.pilot["EncoderDisconnected"]()
        with self.assertRaises(self.pilot["EncoderDisconnected"]):
            self.issue_card()
        self.click.assert_called_once_with(2, 3)

    def test_unknown_result_leaves_first_make_unrepeated(self):
        self.result.side_effect = self.pilot["CardIssueUnknown"]("Unexpected popup")
        with self.assertRaises(self.pilot["CardIssueUnknown"]):
            self.issue_card()
        self.click.assert_called_once_with(2, 3)

    def test_interrupt_during_make_marks_result_unknown(self):
        self.result.side_effect = KeyboardInterrupt
        with self.assertRaisesRegex(self.pilot["CardIssueUnknown"], "Interrupted"):
            self.issue_card()
        self.click.assert_called_once_with(2, 3)

    def test_failed_popup_that_stays_open_blocks_retry(self):
        self.result.return_value = ("encoder failed", 4, 5)
        self.gui.IsWindowVisible.return_value = True
        self.clock.monotonic.side_effect = [0, 6]
        with self.assertRaises(self.pilot["CardEncoderFailed"]):
            self.issue_card()
        self.assertEqual(self.click.call_args_list, [call(2, 3), call(4, 5)])

    def test_changed_form_blocks_retry(self):
        self.result.return_value = ("encoder failed", 4, 5)
        self.verify.side_effect = [3, RuntimeError("The test guest name changed.")]
        with self.assertRaisesRegex(RuntimeError, "guest name changed"):
            self.issue_card()
        self.assertEqual(self.click.call_args_list, [call(2, 3), call(4, 5)])

    def test_success_without_an_identifiable_ok_keeps_the_issued_result(self):
        self.result.return_value = ("operation success", 4, None)
        self.gui.IsWindowVisible.return_value = True
        result = self.issue_card()
        self.assertIn("CARD_ISSUED", result)
        self.assertIn("Clear the success popup", result)
        self.click.assert_called_once_with(2, 3)


class CardResultTest(unittest.TestCase):
    def setUp(self):
        self.pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        self.result = self.pilot["card_result"]
        self.read_text = Mock()
        self.clock = Mock()
        self.result.__globals__.update(
            visible_windows=lambda _: [1, 2],
            child_windows=lambda _: [3, 4],
            owner=lambda _: 42,
            read_text=self.read_text,
            win32gui=SimpleNamespace(
                GetWindowText=lambda _: "Info",
                GetClassName=lambda handle: "Static" if handle == 3 else "Button",
                IsWindowEnabled=lambda _: True,
                GetWindow=lambda *_: 1,
            ),
            time=self.clock,
        )

    def test_recognizes_operation_success(self):
        self.clock.monotonic.return_value = 0
        self.read_text.side_effect = ["Operation success", "OK"]
        self.assertEqual(self.result(42, {1}), ("operation success", 2, 4))

    def test_recognizes_encoder_failed_with_ok_button(self):
        self.clock.monotonic.return_value = 0
        self.read_text.side_effect = ["Encoder failed!", "OK"]
        self.assertEqual(self.result(42, {1}), ("encoder failed", 2, 4))

    def test_recognizes_confirmed_disconnection_during_make(self):
        self.clock.monotonic.return_value = 0
        self.read_text.return_value = "Card encoder no connection!"
        with self.assertRaises(self.pilot["EncoderDisconnected"]):
            self.result(42, {1})

    def test_different_popup_times_out(self):
        self.clock.monotonic.side_effect = [0, 0, 16]
        self.read_text.return_value = "Encoder warning"
        with self.assertRaises(self.pilot["CardIssueUnknown"]):
            self.result(42, {1})

    def test_recycle_confirmation_sends_yes_once_then_waits_for_success(self):
        click = Mock()
        self.clock.monotonic.return_value = 0
        self.read_text.side_effect = [
            "Are you sure to recycle this card?",
            "Are you sure to recycle this card?",
            "Operation success",
        ]
        self.result.__globals__.update(
            post_button_click=click,
            named_buttons=lambda _, __, name: {"yes": [4], "no": [5], "ok": [6]}[name],
        )
        with redirect_stdout(io.StringIO()):
            self.assertEqual(self.result(42, {1}, recycle_dialog=1), ("operation success", 2, 6))
        click.assert_called_once_with(2, 4)

    def test_recycle_confirmation_is_not_accepted_during_issuance(self):
        click = Mock()
        self.clock.monotonic.side_effect = [0, 0, 16]
        self.read_text.return_value = "Are you sure to recycle this card?"
        self.result.__globals__["post_button_click"] = click
        with self.assertRaises(self.pilot["CardIssueUnknown"]):
            self.result(42, {1})
        click.assert_not_called()

    def test_recognizes_write_server_failure_during_recycle(self):
        self.clock.monotonic.return_value = 0
        self.read_text.side_effect = ["Write server failure!", "OK"]
        self.assertEqual(self.result(42, {1}, recycle_dialog=1), ("write server failure", 2, 4))


class RecycleTest(unittest.TestCase):
    def setUp(self):
        self.pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        self.args = SimpleNamespace(pid=42, room="306", room_map="rooms.json", guest_name="PMS UI Test-1234abcd")

    def test_requires_the_issued_test_holder_and_room_read_back(self):
        verify = self.pilot["verified_recycle_button"]
        values = {1: self.args.guest_name, 2: "BuildingGoldenSkyWave Room306"}
        verify.__globals__.update(
            named_buttons=lambda *_: [3],
            child_windows=lambda _: [1, 2],
            owner=lambda _: 42,
            win32gui=SimpleNamespace(GetClassName=lambda _: "Edit"),
            read_text=values.__getitem__,
        )
        self.assertEqual(verify(10, self.args), 3)
        values[1] = "PMS UI Test-9876fedc"
        self.assertIsNone(verify(10, self.args))
        values[1] = self.args.guest_name
        for wrong_position in ("BuildingGoldenSkyWave Room305", "BuildingGoldenSkyWave Room3060",
                               "BuildingGoldenSkyWave Room305, Room306", "BuildingGoldenSkyWave Room305 Room306"):
            with self.subTest(position=wrong_position):
                values[2] = wrong_position
                self.assertIsNone(verify(10, self.args))
        values[2] = "GoldenSkyWave-306"
        self.assertEqual(verify(10, self.args), 3)

    def set_up_recycle_flow(self):
        recycle = self.pilot["recycle_test_card"]
        self.clock = Mock()
        self.clock.monotonic.return_value = 0
        self.click = Mock()
        self.result = Mock(return_value=("operation success", 7, 8))
        self.button = Mock(return_value=6)
        self.close = Mock()
        recycle.__globals__.update(
            time=self.clock,
            win32gui=SimpleNamespace(IsWindowVisible=lambda window: window == 5, IsWindowEnabled=lambda _: True),
            saved_room=lambda *_: {},
            matching_grids=lambda *_: [1],
            named_buttons=lambda *_: [4],
            visible_windows=Mock(side_effect=[[1], [1, 5], [1, 5], [1, 5], [1, 5], [1, 5]]),
            post_button_click=self.click,
            verified_recycle_button=self.button,
            card_result=self.result,
            acknowledge_card_success=Mock(),
            close_recycle_form=self.close,
        )
        return recycle

    def test_waits_ten_seconds_queries_and_recycles_once(self):
        recycle = self.set_up_recycle_flow()
        with redirect_stdout(io.StringIO()) as output:
            recycle(2, 3, self.args)
        self.clock.sleep.assert_called_once_with(10)
        self.assertEqual(self.click.call_args_list, [call(1, 4), call(5, 6)])
        self.assertIn("CARD_RECYCLED", output.getvalue())
        self.close.assert_called_once_with(5, 7, 1, 42)
        self.result.assert_called_once_with(42, {1, 5}, recycle_dialog=5)

    def test_mismatched_card_never_triggers_recycle(self):
        recycle = self.set_up_recycle_flow()
        self.button.return_value = None
        self.clock.monotonic.side_effect = [0, 0, 0, 1, 12]
        with self.assertRaisesRegex(self.pilot["CardRecycleError"], "Could not verify"):
            recycle(2, 3, self.args)
        self.click.assert_called_once_with(1, 4)
        self.result.assert_not_called()

    def test_unknown_recycle_result_never_triggers_a_second_write(self):
        recycle = self.set_up_recycle_flow()
        self.result.side_effect = self.pilot["CardIssueUnknown"]("No response")
        with redirect_stdout(io.StringIO()), self.assertRaisesRegex(self.pilot["CardRecycleError"], "unknown"):
            recycle(2, 3, self.args)
        self.assertEqual(self.click.call_args_list, [call(1, 4), call(5, 6)])
        self.close.assert_not_called()

    def test_write_server_failure_is_acknowledged_before_a_fresh_recycle_attempt(self):
        recycle = self.set_up_recycle_flow()
        self.result.side_effect = [("write server failure", 7, 8), ("operation success", 9, 10)]
        with redirect_stdout(io.StringIO()) as output:
            recycle(2, 3, self.args)
        self.assertEqual(self.click.call_args_list, [call(1, 4), call(5, 6), call(7, 8), call(5, 6)])
        self.assertEqual(self.result.call_args_list, [call(42, {1, 5}, recycle_dialog=5)] * 2)
        self.assertEqual(self.button.call_count, 3)
        self.assertIn("CARD_RECYCLED", output.getvalue())
        self.close.assert_called_once_with(5, 9, 1, 42)

    def test_three_write_failures_stop_the_recycle_loop(self):
        recycle = self.set_up_recycle_flow()
        self.result.return_value = ("write server failure", 7, 8)
        with redirect_stdout(io.StringIO()), self.assertRaisesRegex(self.pilot["CardRecycleError"], "all 3 attempts"):
            recycle(2, 3, self.args)
        self.assertEqual(self.click.call_args_list,
                         [call(1, 4), call(5, 6), call(7, 8), call(5, 6), call(7, 8), call(5, 6)])
        self.close.assert_not_called()

    def test_closes_the_recycle_form_and_waits_for_the_grid(self):
        close = self.pilot["close_recycle_form"]
        click = Mock()
        visible = Mock(side_effect=[False, True, False])
        close.__globals__.update(
            win32gui=SimpleNamespace(IsWindowVisible=visible, IsWindowEnabled=lambda _: True),
            named_buttons=lambda *_: [9],
            post_button_click=click,
        )
        with redirect_stdout(io.StringIO()) as output:
            close(5, 7, 1, 42)
        click.assert_called_once_with(5, 9)
        self.assertIn("Returned to the Lockhub room grid.", output.getvalue())


class SavedTileTest(unittest.TestCase):
    def setUp(self):
        pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        self.wait = pilot["wait_for_saved_tile"]
        self.matches = Mock()
        self.wait.__globals__.update(saved_tiles_on_grid=self.matches, time=Mock())

    def test_waits_for_the_floor_to_redraw_and_the_tile_to_settle(self):
        self.matches.side_effect = [[], [12, 13], [12], [14], [14]]
        self.assertEqual(self.wait(1, {"floor": "GoldenSkyWave-3"}), 14)
        self.assertEqual(self.matches.call_count, 5)

    def test_ambiguous_layout_still_stops(self):
        self.matches.return_value = [12, 13]
        with self.assertRaisesRegex(RuntimeError, "did not settle"):
            self.wait(1, {"floor": "GoldenSkyWave-3"})


class IssuanceStartupTest(unittest.TestCase):
    def test_skips_browser_countdown_for_card_issuance(self):
        pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        prepare = pilot["prepare_saved_room"]
        clock = Mock()
        prepare.__globals__.update(
            time=clock,
            win32gui=SimpleNamespace(GetForegroundWindow=lambda: 2),
            saved_room=lambda *_: {"image": "lockhub"},
            no_encoder_popup=lambda *_, **__: None,
            mapped_tile=lambda *_, **__: (2, 3, (40, 50), 42),
            guest_dialogs=lambda *_: [],
        )
        args = SimpleNamespace(issue_test_card=True, launch_path=None, hide_on_login=False,
                               room="306", room_map="rooms.json", pid=42, dialog_title=None)
        self.assertEqual(prepare(args), (2, 2, 3, (40, 50)))
        clock.sleep.assert_not_called()

    def test_restores_quick_edit_after_an_interrupted_run(self):
        pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        manage_console = pilot["console_without_quick_edit"]
        console = Mock()
        original_mode = 0x00C7
        console.GetConsoleMode.return_value = original_mode
        manage_console.__wrapped__.__globals__["win32console"] = SimpleNamespace(
            STD_INPUT_HANDLE=-10, GetStdHandle=lambda _: console,
        )
        with self.assertRaises(KeyboardInterrupt), manage_console():
            console.SetConsoleMode.assert_called_once_with(0x0087)
            raise KeyboardInterrupt
        self.assertEqual(console.SetConsoleMode.call_args_list, [call(0x0087), call(original_mode)])


class CardFormTest(unittest.TestCase):
    def setUp(self):
        pilot = runpy.run_path(str(Path(__file__).with_name("Prepare-LockhubGuestCard.py")))
        self.verify = pilot["verify_card_form"]
        self.win32con = pilot["win32con"]
        self.checkbox_state = Mock(return_value=self.win32con.BST_UNCHECKED)
        self.status = "Vacant Dirty"
        self.args = SimpleNamespace(pid=42, room="306", guest_name="PMS UI Test")
        self.verify.__globals__.update(
            win32gui=SimpleNamespace(IsWindow=lambda _: True, IsWindowEnabled=lambda _: True),
            owner=lambda _: 42,
            dialog_controls=lambda *_: {"rooms": [5]},
            verify_room=Mock(),
            guest_name_field=lambda _: 6,
            read_text=lambda handle: self.status if handle == 5 else self.args.guest_name,
            cebu_now=lambda: datetime(2030, 1, 1, 10),
            expiry_controls=lambda *_: (None, None),
            verify_expiry=Mock(),
            named_buttons=lambda _, __, label: {"make": [7], "substitute": [8]}[label],
            send=self.checkbox_state,
        )

    def test_accepts_vacant_dirty_with_substitute_unchecked(self):
        self.assertEqual(self.verify(2, self.args, datetime(2030, 1, 1, 12)), 7)

    def test_accepts_occupied_for_an_additional_card(self):
        self.status = "Occupied"
        self.assertEqual(self.verify(2, self.args, datetime(2030, 1, 1, 12)), 7)

    def test_rejects_out_of_service_before_preparing_make(self):
        self.status = "Out Of Service"
        with self.assertRaisesRegex(RuntimeError, "The test room must show"):
            self.verify(2, self.args, datetime(2030, 1, 1, 12))
        self.checkbox_state.assert_not_called()

    def test_clears_substitute_and_reads_it_back(self):
        self.checkbox_state.side_effect = [self.win32con.BST_CHECKED, 0, self.win32con.BST_UNCHECKED]
        self.assertEqual(self.verify(2, self.args, datetime(2030, 1, 1, 12)), 7)
        self.checkbox_state.assert_any_call(8, self.win32con.BM_SETCHECK, self.win32con.BST_UNCHECKED, 0)

    def test_blocks_issuance_when_substitute_stays_enabled(self):
        self.checkbox_state.return_value = 1
        with self.assertRaisesRegex(RuntimeError, "did not clear Substitute"):
            self.verify(2, self.args, datetime(2030, 1, 1, 12))


if __name__ == "__main__":
    unittest.main()
