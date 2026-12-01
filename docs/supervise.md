# Starting ComfyUI from the profile

Use the panel’s **Settings** for everyday startup. For a custom command, environment, or restart policy, add `supervise` under the plugin’s `config` in the profile’s `cordis.patch.yml`. It takes precedence at startup and can run any command in this trusted profile file. See the [security policy](../SECURITY.md).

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
| `logPath` | `~/.dsh/comfyui/comfyui.log`. |
| `restartDelayMs`, `maxRestarts` | `5000` ms and `5` attempts. |
| `probeIntervalMs`, `startTimeoutMs` | `20000` ms between probes and `120000` ms to wait for startup. |

The plugin uses a healthy upstream without starting a duplicate. If it verifies that the listener belongs to `cwd`, it adopts the process and enables **Stop**. Otherwise the service shows as **External** and you stop it where it was launched. On unload, the plugin stops children it started during that load. Adopted and external processes keep running.

Health checks use `/system_stats`. When heavy jobs make it slow to answer, adjust the startup or restart settings for the workload.
