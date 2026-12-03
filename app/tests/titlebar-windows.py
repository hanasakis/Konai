"""Windows desktop acceptance: python tests/titlebar-windows.py <Konai.exe> [screenshot-directory].

Requires Pillow, websocket-client and pywin32; screenshots also need FFmpeg with gfxcapture.
No global mouse/keyboard events: all native operations target the test process.
"""
import argparse
import ctypes
import io
import json
import re
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen

import websocket
import win32con as wc
import win32gui as wg
import win32process
from PIL import Image


def wait(check, message, timeout=12):
    end = time.monotonic() + timeout
    last = None
    while time.monotonic() < end:
        try:
            result = check()
            if result:
                return result
        except (OSError, FileNotFoundError, ValueError) as e:
            last = e
        time.sleep(.08)
    raise AssertionError(f'{message}: {last}')


class Page:
    def __init__(self, profile):
        port = wait(lambda: (profile / 'DevToolsActivePort').read_text().splitlines()[0], 'debug port')
        def target():
            with urlopen(f'http://127.0.0.1:{port}/json/list', timeout=2) as f:
                return next((p for p in json.load(f) if p['type'] == 'page'), None)
        self.ws = websocket.create_connection(wait(target, 'renderer target')['webSocketDebuggerUrl'],
                                               suppress_origin=True, timeout=4)
        self.serial = 0

    def call(self, method, **params):
        self.serial += 1
        self.ws.send(json.dumps(dict(id=self.serial, method=method, params=params)))
        while True:
            r = json.loads(self.ws.recv())
            if r.get('id') == self.serial:
                assert 'error' not in r, r
                return r['result']

    def js(self, expr):
        r = self.call('Runtime.evaluate', expression=expr, returnByValue=True)
        assert 'exceptionDetails' not in r, r
        return r.get('result', {}).get('value')

    def click(self, expr):
        x, y = self.js(f'(()=>{{const r=({expr}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()')
        self.call('Input.dispatchMouseEvent', type='mousePressed', x=x, y=y, button='left', clickCount=1)
        self.call('Input.dispatchMouseEvent', type='mouseReleased', x=x, y=y, button='left', clickCount=1)


def windows(pid, cls):
    result = []
    def visit(h, _):
        if win32process.GetWindowThreadProcessId(h)[1] == pid and wg.IsWindowVisible(h) and wg.GetClassName(h) == cls:
            result.append(h)
    wg.EnumWindows(visit, None)
    return result


def run(exe, screenshots, fixture):
    profile = fixture / 'profile'
    conf = profile / 'conf'
    conf.mkdir(parents=True)
    (conf / 'conf.user.json').write_text(json.dumps(dict(theme='github', followSystemTheme=False)), encoding='utf-8')
    doc = fixture / '标题栏试写.md'
    original = '# 十二月的笔记\n\n记录今天的想法。\n'
    doc.write_text(original, encoding='utf-8')
    capture_flags = ['--disable-gpu'] if screenshots else []
    proc = subprocess.Popen([str(exe), f'--user-data-dir={profile}', '--remote-debugging-port=0', *capture_flags, str(doc)])
    page = None
    try:
        page = Page(profile)
        wait(lambda: page.js("document.querySelector('.cm-content')?.textContent.includes('十二月')"), 'fixture opened')
        hwnd = wait(lambda: next(iter(windows(proc.pid, 'Chrome_WidgetWin_1')), None), 'isolated native window')
        wg.SetWindowPos(hwnd, 0, 0, 0, 1000, 690, wc.SWP_NOACTIVATE | wc.SWP_NOZORDER | wc.SWP_NOMOVE)
        for name in ('GitHub', 'Night'):
            page.click("[...document.querySelectorAll('.konai-menu-item')].find(e=>e.textContent==='主题')")
            page.click(f"[...document.querySelectorAll('.konai-menu-row')].find(e=>e.querySelector('.konai-menu-label')?.textContent==='{name}')")
            wait(lambda: page.js('document.documentElement.dataset.konaiTheme') == name.lower(), 'theme switch')
            bounds = page.js("""(()=>{const o=navigator.windowControlsOverlay,r=o?.getTitlebarAreaRect(),
              bar=document.querySelector('.konai-menubar'),last=bar.querySelector('.konai-menu-item:last-of-type');
              return [o?.visible,r?.x,r?.width,r?.height,innerWidth,devicePixelRatio,
              getComputedStyle(bar).backgroundColor,last?.getBoundingClientRect().right]})()""")
            visible, start, width, height, viewport, dpr, css, last = bounds
            assert visible and 15 < height < 80 and last < start + width < viewport - 50, bounds
            bg = tuple(map(int, re.findall(r'\d+', css)[:3]))
            def hit(x):
                sx, sy = wg.ClientToScreen(hwnd, (round(x*dpr), round(height*dpr/2)))
                return wg.SendMessage(hwnd, wc.WM_NCHITTEST, 0, (sx & 65535) | ((sy & 65535) << 16))
            # Windows distinguishes caption dragging, menu clicks and its native
            # caption buttons; a DOM screenshot alone cannot establish those.
            left = start + width
            tests = [(last-20, wc.HTCLIENT), ((last+left)/2, wc.HTCAPTION)]
            for fraction, code in ((1/6, wc.HTMINBUTTON), (1/2, wc.HTMAXBUTTON), (5/6, wc.HTCLOSE)):
                tests.append((left + (viewport-left)*fraction, code))
            hits = [(round(x), hit(x), expected) for x, expected in tests]
            print(f'{name}: overlay={bounds}, native hit tests={hits}', flush=True)
            assert all(actual == expected for _, actual, expected in hits), hits
            if screenshots:
                # Use the isolated HWND, never crop pixels from an arbitrary foreground window.
                def capture():
                    result = subprocess.run(['ffmpeg', '-v', 'error', '-nostdin',
                        '-filter_complex', f'gfxcapture=hwnd={hwnd}:capture_cursor=0,hwdownload,format=bgra',
                        '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
                        check=True, capture_output=True, timeout=8)
                    im = Image.open(io.BytesIO(result.stdout)).convert('RGB')
                    x = round(im.width - (viewport - (start + width + 8)) * dpr)
                    y = round(height * dpr / 2)
                    area = im.crop((x, y - 3, x + 5, y + 4))
                    if any(max(abs(a-b) for a,b in zip(pixel,bg)) > 5 for pixel in area.get_flattened_data()):
                        return None
                    # Require actual native glyphs over the button background.
                    strip = im.crop((x, y - round(8*dpr), im.width - 10, y + round(8*dpr)))
                    if sum(max(abs(a-b) for a,b in zip(pixel,bg)) > 50 for pixel in strip.get_flattened_data()) < 15:
                        return None
                    boxes = page.js("""Array.from(document.querySelectorAll('.konai-brand,.konai-menu-item,.cm-line')).filter(e=>e.matches('.konai-brand')||e.textContent.trim()).map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom]})""")
                    assert len(boxes) >= 10
                    def ink(box):
                        block = im.crop(tuple(round(v*dpr) for v in box))
                        pixels = block.get_flattened_data()
                        base = max(block.getcolors(block.width*block.height), key=lambda p:p[0])[1]
                        return sum(max(abs(a-b) for a,b in zip(p,base)) > 36 for p in pixels)
                    counts = [ink(box) for box in boxes]
                    print(f'{name} glyph pixels per logo, menus and document lines: {counts}', flush=True)
                    if min(counts) < 8:
                        return None
                    return im
                shot = wait(capture, 'native shot contains themed controls and glyphs', 5)
                screenshots.mkdir(parents=True, exist_ok=True)
                shot.save(screenshots / f'Konai-标题栏-{name}.png')
        for command, state in [(wc.SC_MINIMIZE, lambda: wg.IsIconic(hwnd)),
                               (wc.SC_RESTORE, lambda: not wg.IsIconic(hwnd)),
                               (wc.SC_MAXIMIZE, lambda: wg.GetWindowPlacement(hwnd)[1] == wc.SW_SHOWMAXIMIZED),
                               (wc.SC_RESTORE, lambda: wg.GetWindowPlacement(hwnd)[1] == wc.SW_SHOWNORMAL)]:
            wg.PostMessage(hwnd, wc.WM_SYSCOMMAND, command, 0)
            wait(state, f'native system command {command}')
        page.click("document.querySelector('.cm-content')")
        page.call('Input.insertText', text='保留这段')
        wait(lambda: page.js("!!document.querySelector('.konai-tab.active .dot')"), 'dirty tab')
        wg.PostMessage(hwnd, wc.WM_SYSCOMMAND, wc.SC_CLOSE, 0)
        modal = "document.querySelector('dialog[open][role=alertdialog]')"
        wait(lambda: page.js(f'!!{modal}'), 'themed unsaved prompt')
        assert not windows(proc.pid, '#32770'), 'a second, unthemed prompt opened'
        page.click(f"[...{modal}.querySelectorAll('button')].find(b => b.textContent.trim() === '取消')")
        wait(lambda: not page.js(f'!!{modal}'), 'dismiss prompt')
        assert wg.IsWindow(hwnd) and page.js("document.querySelector('.cm-content').textContent.includes('保留这段')")
        assert doc.read_text(encoding='utf-8') == original
        print('PASS: native minimize/restore/maximize/restore; cancelling the themed close prompt preserves unsaved edits.', flush=True)
    finally:
        if page:
            page.ws.close()
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=8)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('exe', type=Path)
    parser.add_argument('screenshots', nargs='?', type=Path)
    args = parser.parse_args()
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
    with tempfile.TemporaryDirectory(prefix='konai-titlebar-', ignore_cleanup_errors=True) as folder:
        run(args.exe.resolve(), args.screenshots, Path(folder))
