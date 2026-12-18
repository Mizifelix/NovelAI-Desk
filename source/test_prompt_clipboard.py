import ctypes
from pathlib import Path
from test_storage_support import TemporaryLibrary
import unittest
from unittest.mock import MagicMock, patch

from app import Api


class ClipboardTests(unittest.TestCase):
    def setUp(self):
        self.temp=TemporaryLibrary()
        self.api=Api(Path(self.temp.name))
        self.user=MagicMock()
        self.kernel=MagicMock()
        self.user.OpenClipboard.return_value=1
        self.user.IsClipboardFormatAvailable.return_value=1
        self.user.GetClipboardData.return_value=0x123456789
        self.buffer=ctypes.create_unicode_buffer('【画面正面】\n中文 {{prompt}}\n【角色 1：甲】\n正面：silver hair')
        self.kernel.GlobalLock.return_value=ctypes.addressof(self.buffer)
        self.loader=patch('app.ctypes.WinDLL',side_effect=lambda name,**kw:self.user if name=='user32' else self.kernel)
        self.loader.start()

    def tearDown(self):
        self.loader.stop()
        self.temp.cleanup()

    def test_unicode_clipboard_read_and_release(self):
        self.assertEqual(self.api.read_clipboard(),self.buffer.value)
        self.kernel.GlobalLock.assert_called_once_with(0x123456789)
        self.kernel.GlobalUnlock.assert_called_once_with(0x123456789)
        self.user.CloseClipboard.assert_called_once()
        self.assertEqual(self.kernel.GlobalLock.restype,ctypes.c_void_p)

    def test_busy_clipboard(self):
        self.user.OpenClipboard.return_value=0
        with self.assertRaisesRegex(OSError,'Ctrl'): self.api.read_clipboard()
        self.user.CloseClipboard.assert_not_called()

    def test_no_text_closes_clipboard(self):
        self.user.IsClipboardFormatAvailable.return_value=0
        with self.assertRaisesRegex(ValueError,'没有文字'): self.api.read_clipboard()
        self.user.CloseClipboard.assert_called_once()
        self.kernel.GlobalLock.assert_not_called()

    def test_missing_handle_closes_clipboard(self):
        self.user.GetClipboardData.return_value=0
        with self.assertRaises(OSError): self.api.read_clipboard()
        self.user.CloseClipboard.assert_called_once()
        self.kernel.GlobalLock.assert_not_called()

    def test_failed_lock_closes_clipboard(self):
        self.kernel.GlobalLock.return_value=0
        with self.assertRaises(OSError): self.api.read_clipboard()
        self.user.CloseClipboard.assert_called_once()
        self.kernel.GlobalUnlock.assert_not_called()


if __name__=='__main__': unittest.main()
