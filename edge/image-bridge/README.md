# Mush-AI HTTP Image Bridge (`systemd` Setup)

Runs `stream_upload.py` as a background `systemd` service on the Raspberry Pi (`BridgeAI`) so it starts automatically on boot and restarts if it crashes.

## Prerequisites

- Raspberry Pi connected on Wi-Fi with static IP `192.168.100.240`
- Virtual environment created in `edge/image-bridge/.venv` with dependencies (`boto3`, etc.) installed
- `.env` file present in the project root (`/home/mushroom/Projects/jhubStuff/mush-ai-dashboard/.env`) containing `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_BUCKET`

## Step-by-Step Setup

<Steps>
  <Step subtitle="2 min" title="Create the systemd Service File">
    Create `/etc/systemd/system/mush-ai-http-bridge.service` with your Pi user (`mushroom`), working directory, and virtual environment Python path:

    ```ini
    [Unit]
    Description=Mush-AI HTTP Image Upload Bridge
    After=network-online.target
    Wants=network-online.target

    [Service]
    Type=simple
    User=mushroom
    WorkingDirectory=/home/mushroom/Projects/jhubStuff/mush-ai-dashboard/edge/image-bridge
    ExecStart=/home/mushroom/Projects/jhubStuff/mush-ai-dashboard/edge/image-bridge/.venv/bin/python stream_upload.py
    Restart=always
    RestartSec=5

    [Install]
    WantedBy=multi-user.target
    ```

    *Verification:* Running `cat /etc/systemd/system/mush-ai-http-bridge.service` displays the unit file with no syntax typos or wrong paths.
  </Step>
  <Step subtitle="1 min" title="Reload systemd and Enable Auto-Start on Boot">
    Reload `systemd` unit definitions and enable the service so it starts on boot:

    ```bash
    sudo systemctl daemon-reload
    sudo systemctl enable mush-ai-http-bridge
    ```

    *Verification:* `sudo systemctl is-enabled mush-ai-http-bridge` prints `enabled`.
  </Step>
  <Step subtitle="2 min" title="Start the Service and Check Status">
    Start the service and verify it stays running:

    ```bash
    sudo systemctl start mush-ai-http-bridge
    sudo systemctl status mush-ai-http-bridge
    ```

    *Verification:* Status shows `active (running)` without `code=exited` or `failed`.
  </Step>
  <Step subtitle="2 min" title="Watch Live Logs and Test an Upload">
    Stream service logs and send a test JPEG to `http://192.168.100.240:8000/upload`:

    ```bash
    sudo journalctl -u mush-ai-http-bridge -f
    ```

    In a second terminal:

    ```bash
    curl -i -X POST --data-binary @test.jpg "[http://192.168.100.240:8000/upload?cam=testcam](http://192.168.100.240:8000/upload?cam=testcam)"
    ```

    *Verification:* `curl` returns `HTTP/1.1 200 OK` and the `journalctl` output logs the upload without errors.
  </Step>
</Steps>

## Useful Management Commands

- **Restart after code/config edits:** `sudo systemctl restart mush-ai-http-bridge`
- **Stop service:** `sudo systemctl stop mush-ai-http-bridge`
- **View recent logs:** `sudo journalctl -u mush-ai-http-bridge -n 50 --no-pager`
