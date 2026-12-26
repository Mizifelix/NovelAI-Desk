"""Shared public branding and Windows library location."""
import os
from pathlib import Path


APP_TITLES = {
    'zh-CN': 'NovelAI-Shang 工作台',
    'en': 'NovelAI-Shang Studio',
    'ja': 'NovelAI-Shang スタジオ',
}


def public_data_dir():
    root = Path(os.environ['LOCALAPPDATA'])
    current = root / 'NovelAI-Shang Public'
    previous = root / 'NovelAI Desk Public'
    # Keep an existing library and its protected credentials in place on upgrade.
    return previous if not current.exists() and previous.is_dir() else current
