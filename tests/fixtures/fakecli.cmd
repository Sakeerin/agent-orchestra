@ECHO OFF
REM เลียนแบบ npm shim: forward %* ต่อไปให้ node เหมือน claude.cmd / codex.cmd
node "%~dp0echo-argv.cjs" %*
