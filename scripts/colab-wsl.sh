#!/bin/bash
# Runs one Colab CLI command as the normal WSL user (called as root by scripts/gpu-up.ps1).
#   bash colab-wsl.sh "<colab arguments>"       env COLAB_TIMEOUT = seconds (default 300)
# WSL resets its DNS on every start, so it is set here each time. stdin is empty so the CLI never waits for input.
rm -f /etc/resolv.conf; printf 'nameserver 8.8.8.8\n' > /etc/resolv.conf
su - abdulkareem -c "export PATH=\$HOME/.local/bin:\$PATH; timeout ${COLAB_TIMEOUT:-300} colab $1 < /dev/null 2>&1 | cut -c1-200 | tail -40"
