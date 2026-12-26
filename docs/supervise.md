# Starting ComfyUI from the profile

Use **Settings** in the panel for everyday startup. For a custom command, environment, or restart policy, add `supervise` under the plugin’s `config` in your profile’s `cordis.patch.yml`. With `supervise.enabled` set to `true`, the panel hides its startup form and uses the profile for every start and restart. Anyone who can edit this file can run commands on the DSH host. See the [security policy](../SECURITY.md).

Process management requires an HTTP root URL on `127.0.0.1`, `localhost` or `[::1]` with an explicit port other than HTTP's default 80 (such as `8188`) and no credentials, query or fragment. Other URLs use **Connection only** mode, even with `supervise.enabled`. Start and stop those servers where they run.

```yaml
- insert:
    - id: dsh-comfyui-panel
      name: dsh-comfyui-panel
      config:
        upstream: http://127.0.0.1:8188
        prefix: /comfyui
        supervise:
          enabled: true
          command: /opt/ComfyUI/.venv/bin/python
          args: [main.py, --listen, 127.0.0.1, --port, '8188']
          cwd: /opt/ComfyUI
          logPath: /var/log/comfyui/comfyui.log
```

| Field | Default or requirement |
| --- | --- |
| `enabled` | `false`. Set `true` to use the profile settings at startup. |
| `cwd` | Required when enabled. Use the actual ComfyUI working directory, including the inner `ComfyUI` directory for a portable build. |
| `command`, `args` | `python3` and `[main.py, --listen, 127.0.0.1]`. Set `--port` to match `upstream` when using a different port. |
| `env` | An optional map of environment overrides. Defaults to an empty map. |
| `logPath` | `~/.dsh/comfyui/comfyui.log` by default, or `$DSH_HOME/comfyui/comfyui.log` if you set `DSH_HOME`. |
| `restartDelayMs`, `maxRestarts` | `5000` ms and `5` attempts. |
| `probeIntervalMs`, `startTimeoutMs` | `20000` ms between probes and `120000` ms to wait for startup. |

When `upstream` uses `[::1]`, also set `--listen ::1` in `args`; the default child command listens on IPv4 `127.0.0.1` only.

The plugin uses a healthy upstream without starting a duplicate. If it can identify a single listener PID and verify its working directory against `cwd`, it adopts the process and enables **Stop**. Ambiguous listeners remain **External**. Stop those processes where they were launched. On unload, the plugin cancels monitoring and stops children it started during that load. Adopted and external processes keep running.

Health checks use `/system_stats`. If startup times out and the child is still alive, wait for a successful probe or use **Stop** before starting again. When heavy jobs make it slow to answer, adjust the startup or restart settings for the workload.

For a process the panel adopted by PID, **Stop** checks that the PID still has the start identity it recorded when adopting it before sending `SIGTERM` and again before `SIGKILL`. If the identity changed (for example after the original process exited and the PID was reused), the panel leaves the process alone and logs a warning. While a process is adopted, health-check failures never trigger a replacement launch as long as that PID is still alive.
