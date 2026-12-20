import csv
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app import ai, api


class ReplyTests(unittest.TestCase):
    def test_clear_replies_stay_local(self):
        with patch.dict(sys.modules, {"anthropic": Mock()}) as modules:
            for body, category in [("No thanks!", "Not Interested"), ("Wrong person", "Wrong Person"),
                                   ("Please don’t email me", "Do Not Contact"),
                                   ("x" * 1700 + " remove me", "Do Not Contact")]:
                self.assertEqual(ai.classify("Re: hello", body, "test"), (category, "rules"))
            modules["anthropic"].Anthropic.assert_not_called()

    def test_quoted_footer_is_not_an_opt_out(self):
        text = ai.strip_quoted("Yes please\nOn Friday Pat wrote:\n> unsubscribe")
        self.assertFalse(ai.requested_opt_out("Re: unsubscribe options", text))
        self.assertTrue(ai.requested_opt_out(" Unsubscribe ", ""))

    def test_remote_budget_and_context(self):
        sdk = Mock()
        create = sdk.Anthropic.return_value.beta.messages.create
        create.return_value = SimpleNamespace(stop_reason="end_turn", content=[
            SimpleNamespace(type="text", text='{"category":"Meeting Request"}')])
        with patch.dict(sys.modules, {"anthropic": sdk}):
            result = ai.classify("s" * 500, "Hello " + "x" * 6000 + " book a call?\n> secret", "test")
        self.assertEqual(result, ("Meeting Request", "ai"))
        args = create.call_args.kwargs
        content = args["messages"][0]["content"]
        self.assertLess(len(content), 2700)
        self.assertIn("Hello", content)
        self.assertTrue(content.endswith("book a call?"))
        self.assertLessEqual(args["max_tokens"], 256)

    def test_export_escapes_headers_and_text_but_keeps_numbers(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(api.paths, "downloads_dir", return_value=Path(tmp)):
            result = api._write_csv("test", ["=formula", "count"], [["\t+123", -2], ["a,b", 0]])
            with open(result["path"], encoding="utf-8-sig", newline="") as stream:
                self.assertEqual(list(csv.reader(stream)), [["'=formula", "count"], ["'\t+123", "-2"], ["a,b", "0"]])
