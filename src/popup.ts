import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ngtHome } from "./activity.js";
import { startDashboard } from "./dashboard.js";
import { callsToShow } from "./live.js";
import { POPUP_TITLE } from "./popup-page.js";

const WIDTH = 333;
const HEIGHT = 530;
/** A page that has not asked for this long is closed. */
const CLOSED_AFTER_MS = 2500;
/** Time the window gets to load before it is opened again. */
const OPENING_MS = 10_000;

export interface WatchOptions {
  open: () => void;
  /** Calls the page has shown; calls from before the start are added. */
  seen: Set<string>;
  lastPoll: () => number;
  everyMs?: number;
}

/** Opens the window when a call starts that no open window has shown. Closing it does not bring it back for that call. */
export function watchForCalls({ open, seen, lastPoll, everyMs = 400 }: WatchOptions): { stop: () => void } {
  for (const call of callsToShow()) seen.add(call.id);
  let openedAt = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    if (now - lastPoll() < CLOSED_AFTER_MS || now - openedAt < OPENING_MS) return;
    if (callsToShow(now).every((call) => seen.has(call.id))) return;
    openedAt = now;
    open();
  }, everyMs);
  return { stop: () => clearInterval(timer) };
}

function findBrowser(): string | undefined {
  const roots = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA];
  return ["Microsoft\\Edge\\Application\\msedge.exe", "Google\\Chrome\\Application\\chrome.exe"]
    .flatMap((path) => roots.filter((root) => root !== undefined).map((root) => join(root, path)))
    .find((path) => existsSync(path));
}

/** Puts our window, found by its title, in the bottom right corner above other windows, without taking the keyboard. */
const ICON_PATH = fileURLToPath(new URL("../icon.png", import.meta.url)).replaceAll("'", "''");

const PLACE_WINDOW = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class NgtPopup {
  delegate bool Each(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool on);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  // Windows lets only the thread that has the keyboard pass it on, so join it for a moment.
  public static void GiveBack(IntPtr popup, IntPtr before) {
    if (before == IntPtr.Zero || before == popup || GetForegroundWindow() != popup) return;
    uint owner = GetWindowThreadProcessId(popup, IntPtr.Zero), me = GetCurrentThreadId();
    AttachThreadInput(me, owner, true);
    SetForegroundWindow(before);
    AttachThreadInput(me, owner, false);
  }
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static IntPtr Find(string title) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, p) => {
      var s = new StringBuilder(256); GetWindowText(h, s, 256);
      if (IsWindowVisible(h) && s.ToString() == title) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
[void][NgtPopup]::SetProcessDPIAware()
$before = [NgtPopup]::GetForegroundWindow()
[Console]::Out.WriteLine('ready')
for ($i = 0; $i -lt 100; $i++) {
  $h = [NgtPopup]::Find('${POPUP_TITLE}')
  if ($h -ne [IntPtr]::Zero) {
    $scale = [NgtPopup]::GetDpiForWindow($h) / 96
    $w = [int](${WIDTH} * $scale); $t = [int](${HEIGHT} * $scale)
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    [void][NgtPopup]::SetWindowPos($h, [IntPtr](-1), $area.Right - $w - 16, $area.Bottom - $t - 16, $w, $t, 0x0010)
    # The browser enlarges a small copy of the logo for the taskbar; draw it at the size Windows shows (WM_SETICON, big).
    $icon = [IntPtr]::Zero
    try {
      $size = [int](32 * $scale)
      $bitmap = New-Object System.Drawing.Bitmap $size, $size
      $canvas = [System.Drawing.Graphics]::FromImage($bitmap)
      $canvas.InterpolationMode = 'HighQualityBicubic'
      $canvas.PixelOffsetMode = 'HighQuality'
      $canvas.DrawImage([System.Drawing.Image]::FromFile('${ICON_PATH}'), 0, 0, $size, $size)
      $icon = $bitmap.GetHicon()
    } catch {}
    # The browser can undo "on top" and the logo while it is still loading, so set them again without moving the window.
    for ($j = 0; $j -lt 10; $j++) {
      if ($giveBack -and $j -lt 3) { [NgtPopup]::GiveBack($h, $before) }
      [void][NgtPopup]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0013)
      if ($icon -ne [IntPtr]::Zero) { [void][NgtPopup]::SendMessage($h, 0x80, [IntPtr]1, $icon) }
      Start-Sleep -Milliseconds 500
    }
    # Windows drops the logo when this process ends, so stay until the window closes.
    while ($icon -ne [IntPtr]::Zero -and [NgtPopup]::IsWindow($h)) { Start-Sleep -Seconds 1 }
    exit 0
  }
  Start-Sleep -Milliseconds 100
}
exit 1
`;

function openWindow(browser: string, url: string, byUser: boolean): void {
  const failed = (err: Error) => console.error(`The pop-up window could not be opened: ${err.message}`);
  let started = false;
  const openBrowserWindow = () => {
    if (started) return;
    started = true;
    // A profile of its own, so the window never joins or changes the user's browser.
    const args = [
      `--app=${url}`,
      `--user-data-dir=${join(ngtHome(), "popup-window")}`,
      `--window-size=${WIDTH},${HEIGHT}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-mode",
      "--disable-extensions",
      "--disable-sync",
    ];
    spawn(browser, args, { stdio: "ignore" }).on("error", failed);
  };
  // The helper first notes which window has the keyboard, so it can give it back. Without the helper, open anyway.
  const script = `$giveBack = $${byUser ? "false" : "true"}\n${PLACE_WINDOW}`;
  const helper = spawn(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
  );
  helper.stdout.once("data", openBrowserWindow);
  helper.once("exit", openBrowserWindow);
  helper.on("error", openBrowserWindow);
  setTimeout(openBrowserWindow, 4000).unref();
}

/** `npx @ngtchain/mcp popup`: waits for paid calls in any app and shows them, until Ctrl+C. */
export async function runPopup(): Promise<number> {
  const browser = process.platform === "win32" ? findBrowser() : undefined;
  if (!browser) {
    console.error("The live pop-up needs Windows with Microsoft Edge or Google Chrome. The dashboard command works everywhere.");
    return 1;
  }
  const seen = new Set<string>();
  // The first window counts as open while it loads.
  let lastPoll = Date.now() + OPENING_MS;
  const dashboard = await startDashboard({
    onLivePoll: (ids) => {
      lastPoll = Date.now();
      for (const id of ids) seen.add(id);
    },
  });
  const watcher = watchForCalls({ open: () => openWindow(browser, `${dashboard.url}popup`, false), seen, lastPoll: () => lastPoll });
  // Shown at the start, so keys can be added before the first call. This one stays until the user closes it.
  openWindow(browser, `${dashboard.url}popup#stay`, true);
  console.log("NGT Chain pop-up is waiting. Its window stays open until you close it.");
  console.log("If you close it, it comes back when an AI app makes a paid call, and hides again afterwards.");
  console.log("Leave this running. Press Ctrl+C to stop it.");
  await new Promise<void>((resolve) => process.once("SIGINT", resolve));
  watcher.stop();
  dashboard.close();
  return 0;
}
