@echo off
REM One-time Google login for the Colab command line (runs inside WSL Ubuntu).
REM 1) it prints a long accounts.google.com link  2) open it in Chrome, sign in, approve
REM 3) Google shows a code: copy it and paste it into this window, press Enter.
REM It then prints your compute-unit balance. The login is saved, so you do this only once.
wsl -d Ubuntu-22.04 -u root -- bash -c "rm -f /etc/resolv.conf; printf 'nameserver 8.8.8.8\n' > /etc/resolv.conf"
wsl -d Ubuntu-22.04 -u abdulkareem -- /home/abdulkareem/.local/bin/colab usage
pause
