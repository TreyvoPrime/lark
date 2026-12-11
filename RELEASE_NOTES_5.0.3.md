# Lark 5.0.3 — Updates work again

Lark 5.0.3 fixes in-app updates. On many computers Lark downloaded a new version but never switched to it, so it stayed on the old one.

## Fixed

- **Updates that downloaded but never installed.** Lark Desktop 5.0.1 and 5.0.2 tried to switch to the new files once, at the exact moment the window opened, while the previous Lark was often still closing. If that one try failed, nothing tried again, and Lark kept opening the old version. 5.0.3 tries again until the files are free, on every launch, and also switches in the new `Lark Desktop.exe`. The previous files are kept as `.bak`.
- **Restart to update closed Lark instead of reopening it.** On Windows, the relaunch after an update could be stopped together with the old window, or give up because the old window was still closing. Lark now comes back on its own.
- **Missing Git and helper files after updating from 4.x.** Installs that updated from 4.0–4.9.1 could arrive without `lark-git.exe` (Pull, Changed files, Switch branch), and installs from before 4.8 also without `lark-native.exe` or `lark-bluetooth.exe`. 5.0.3 puts back any missing helper automatically a few seconds after it starts, from the official update, checked with SHA-256.
- **Portable (zip) copies that stopped updating.** A portable copy that took an earlier update could be treated as Lark Desktop afterwards, and later updates went into an `app\lark.jar` that the portable launcher never runs. 5.0.3 updates the jar the launcher actually runs.
- **Lark Desktop Setup now upgrades in place safely.** It asks you to close Lark first, keeps a copy of the previous version in `%LOCALAPPDATA%\Lark\backup-before-5.0.3`, and removes leftover `.pending` files from failed updates. Your settings and projects in `.lark` are never touched.

## If Lark is stuck on 4.9.1 or 5.0 (Windows)

Lark 4.9.1 and 5.0 can't finish an update by themselves: their `Lark Desktop.exe` never switches in the downloaded files. Updating 5.0.3 yourself once fixes it, and later updates then work normally:

1. Close every Lark window. Check the system tray too.
2. Download **LarkDesktopSetup.exe** from https://github.com/TreyvoPrime/lark/releases/latest
3. Run it and keep the folder it suggests (`%LOCALAPPDATA%\Programs\Lark`, where Lark is already installed). Setup replaces the program files only. Your settings, themes and projects in `.lark` and your projects folder stay as they are.
4. Open Lark Desktop. It should say **5.0.3**.

Alternative, if the update already downloaded: close Lark and run **Finish Lark Update.bat** (attached to this release). It switches in the downloaded `.pending` files and keeps the old ones as `.bak`.

## If Lark is stuck on 5.0.1 or 5.0.2

Install 5.0.3 with the same steps above. After that, in-app updates work again.

## If you use the portable zip

Close Lark and unzip the new portable/Desktop zip over your Lark folder, or use **Finish Lark Update.bat** / `finish-lark-update.sh`. Don't delete your `.lark` folder.
