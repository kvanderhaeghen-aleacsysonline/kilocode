VS NEXT
=======
VS Next is the Kilo Code VS Code extension plus a local Sweep next-edit model.
You get next-edit suggestions that are free and unlimited, and your code stays
on your PC.

Requirements
------------
- Windows 10 or 11
- VS Code
- NVIDIA GPU recommended (works on other GPUs via Vulkan, but slower)
- About 2-6 GB of disk space (llama.cpp + model)

Install
-------
1. Double-click VS-Next-Setup-<version>.exe.
   If SmartScreen warns: More info -> Run anyway.
2. Wait until it prints "Done" (the first run downloads the model).

After install
-------------
- Restart VS Code.
- Tab accepts ghost text and jump edits. Esc dismisses.
- Command "VS Next: Stop model server" frees GPU memory.
- To go back to Kilo's cloud autocomplete, set
  kilo-code.new.autocomplete.mode = fim

Uninstall
---------
Open %LOCALAPPDATA%\vs-next, right-click uninstall.ps1 -> Run with PowerShell.
(Run it as: uninstall.ps1 -RemoveModels  to also delete the downloaded Sweep models.)

License
-------
AGPL-3.0. Includes code from sr-tream/vscode-nes.
