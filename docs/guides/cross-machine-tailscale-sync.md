# Use one Todo database from two computers, over your LAN and Tailscale

One computer, the host, runs `todo-server` and holds the database. The others are clients: their CLI and desktop app reach the host over an ordered list of routes and take the first one that answers. Nothing is copied or merged between databases ([ADR-0032](../adr/0032-remote-hosts-by-ordered-routes.md)).

This guide sets up `desk`, a Windows computer, as the host and a Mac as the client. The names are examples, so put yours in their place:

| In this guide | Yours |
| --- | --- |
| `desk` | the name of the host, here and in `--remote` |
| `desk.example-tailnet.ts.net` | the host's full MagicDNS name, from `tailscale status` |
| `192.168.1.20` | the host's LAN address, fixed with a DHCP reservation in the router |
| `work` | a Profile that exists on the host |

Failover is tested with the compiled server and CLI behind two test addresses. The Tailscale and Windows commands below have not been run on these two computers yet. After each step, `curl …/health` or `todo remote status` shows whether it worked.

```mermaid
flowchart LR
  Mac["Mac: todo and the desktop app"]
  Mac -->|"route 1: Direct LAN, http, port 4311"| Proxy["port proxy on desk"]
  Mac -->|"route 2: Tailscale Serve, https"| Serve["tailscale serve on desk"]
  Proxy --> Server["todo-server on 127.0.0.1:4311"]
  Serve --> Server
```

## Choose your routes

Tailscale Serve alone is enough, and it is the safer choice. It is encrypted, its certificate proves which computer answered, and two computers on one LAN usually reach each other directly through Tailscale too.

Add the LAN route when the Mac should still reach the host while Tailscale is off or signed out. Use it only on a network you trust:

- **It is not encrypted.** Anyone who can read that network can read the Tasks and the credential sent over it.
- **Nothing on it stops an attacker who pretends to be the host.** The server keeps a random id beside its database and names it in `/health`. A client learns that id over `https://` and then gives a LAN address nothing until it repeats the id. This stops accidents, such as another computer that has the address on another network. It does not stop somebody on the LAN who copies `/health` to collect your credential.
- **Any device there can reach the sign-in,** and 10 wrong passphrases lock sign-in for an hour. Access Tokens keep working during that hour.

So use an Access Token on the clients, not an Owner Session from `todo login`. A token can do less, and `todo token revoke` ends it. Both work over the LAN route, and the CLI and the desktop app warn about it.

With both routes stored, the first connection needs the `https://` one, because only that one can confirm the host. After that the LAN route works alone, also after the host was updated.

## 1. Set up the host, desk

Run these in PowerShell on the host.

1. **Install Tailscale and sign in.** In the Tailscale admin console, under DNS, turn on MagicDNS and HTTPS Certificates. Then read the host's full name:

   ```powershell
   (tailscale status --json | ConvertFrom-Json).Self.DNSName
   ```

2. **Say under which names the server may be reached.** The server refuses every other `Host` with 403. A comma separates the names. A scheme, a port or a final dot does no harm, and `*.example-tailnet.ts.net` allows every computer of the tailnet.

   ```powershell
   [Environment]::SetEnvironmentVariable("TODO_ALLOWED_HOSTS", "desk.example-tailnet.ts.net,192.168.1.20", "User")
   ```

   Only a server started after this reads it. Close the desktop app, stop a server that is already running with `Stop-Process -Name todo-server`, and open a new PowerShell window.

3. **Keep the server running.** Windows has no managed server yet, so let Task Scheduler start it when you sign in. Set `$server` to where `todo-server.exe` is.

   ```powershell
   $server   = "C:\todo\todo-server.exe"
   $action   = New-ScheduledTaskAction -Execute $server
   $trigger  = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
   $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
   Register-ScheduledTask -TaskName "todo-server" -Action $action -Trigger $trigger -Settings $settings
   Start-ScheduledTask -TaskName "todo-server"
   curl.exe -sS http://127.0.0.1:4311/health
   ```

   The last command prints `"service":"todo-server"`. Also turn off sleep while the computer is plugged in: a sleeping host answers on no route.

4. **Route 2: Tailscale Serve.** With `--bg` it survives a restart.

   ```powershell
   tailscale serve --bg --https=443 http://127.0.0.1:4311
   tailscale serve status
   ```

   This reaches only your own tailnet. Do not use `tailscale funnel`, which publishes to the internet.

5. **Route 1: the LAN (optional).** `todo-server` listens only on `127.0.0.1`, so Windows forwards the LAN address to it. Run this in PowerShell as Administrator:

   ```powershell
   netsh interface portproxy add v4tov4 listenaddress=192.168.1.20 listenport=4311 connectaddress=127.0.0.1 connectport=4311
   New-NetFirewallRule -DisplayName "Todo on the LAN" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4311 -Profile Private -RemoteAddress LocalSubnet
   ```

   The network must be set to Private in Windows. The port proxy needs the IP Helper service, which runs by default.

   The port proxy copies bytes and does not say where a request came from. A computer on the LAN that sends `Host: localhost` therefore looks to `todo-server` like a program on this computer. That is why the profiler is off while `TODO_ALLOWED_HOSTS` is set. Everything else except `/health` needs a credential or the Owner passphrase, on the LAN as on this computer. If you clear `TODO_ALLOWED_HOSTS`, remove the port proxy too, as described under [Undo](#undo).

6. **Issue an Access Token for the Mac.** It is shown once. It ends after 90 days unless you pass `--expires-at`, and `todo token revoke` ends it at any time without touching other computers.

   ```powershell
   todo login --profile work
   todo token issue macbook --scope read-write --profile work
   ```

   `--profile work` names the sign-in to use, so every later command here needs it too. `todo profile use work` makes it the default. A token without `--scope read-write` can only read.

   On a new database, set the Owner passphrase first: use the desktop app's first-run setup, or in PowerShell 7 `Read-Host -MaskInput "Owner passphrase" | todo init --password-stdin --profile work`. Add `--target-profile <id>` to the second command to limit the token to one Profile. `todo profile list --profile work` shows the ids.

## 2. Set up the Mac

1. Install Tailscale, sign in to the same tailnet, and check both routes. Each command prints `"service":"todo-server"`:

   ```sh
   curl -sS https://desk.example-tailnet.ts.net/health
   curl -sS http://192.168.1.20:4311/health
   ```

2. Store the host. The first route is preferred. Leave out the LAN address if you skipped that route.

   ```sh
   todo remote add desk http://192.168.1.20:4311 https://desk.example-tailnet.ts.net
   ```

3. Store the Access Token. The prompt does not show it, and it never belongs on a command line.

   ```sh
   todo remote token desk
   ```

4. Check the routes and the token, then use them:

   ```sh
   todo remote status desk
   todo list --remote desk --profile work
   ```

5. Make the host the default, if you like. `--remote local` still means the server on the Mac, which has its own database and needs its own `todo login`.

   ```sh
   todo remote use desk
   todo list --profile work
   todo remote use --clear
   ```

   A command that changed something on the host says `Saved on desk`. With `--format json` its report has `"host": "desk"` instead.

**The desktop app** has its own list and its own sign-in. Open Settings (⌘,), choose Server, then Remote hosts, then Add a remote host, and enter the same two addresses. Choose the host, then sign in with "Use an Access Token". Issue a second token for it, so that each can be revoked alone. The sidebar shows the host with `Direct LAN` or `Tailscale Serve`, and Settings shows every route with its latency or its problem. macOS asks once whether Todo may find devices on your local network. The LAN route needs that permission.

**Commands for the Owner**, such as `todo token issue` or `todo snapshot restore`, need an Owner Session instead of a token: `todo login --remote desk --profile work`. When the host has an `https://` route the passphrase is sent only over that one. The Session it returns ends after a week. If an Access Token is stored too, commands that a token may run then use the token and say so, and `todo logout --remote desk --profile work` forgets the old Session.

## 3. Check that failover works

Do this once, at home, with both routes stored.

1. **Both routes answer.** `todo remote status desk` prints `connected over Direct LAN`, and both routes are `reachable`.

2. **Take the LAN route away.** On the host, as Administrator:

   ```powershell
   netsh interface portproxy delete v4tov4 listenaddress=192.168.1.20 listenport=4311
   ```

   Or leave the LAN: put the Mac on a phone's hotspot.

3. **Write while it is gone.** The command succeeds over Tailscale Serve, and the status names the reason for the other route:

   ```sh
   todo add "Written over Tailscale" --remote desk --profile work
   todo remote status desk
   ```

   In the desktop app the badge changes to `Tailscale Serve` within about 15 seconds, sooner if you change something. The other way round, away from a tunnel that went silent, takes about 20 seconds.

4. **Bring the LAN route back** with the `add` command from step 1.5. The next CLI command uses it again. The desktop app moves back by itself within about 15 seconds, and `Check now` in Settings does it at once.

5. **Nothing was lost.** The Task from step 3 is there once:

   ```sh
   todo list --remote desk --profile work --text "Written over Tailscale"
   ```

## What a change of route does to a write

- A write that never left the Mac is sent again over the next route. The connection was refused, so the host cannot have seen it.
- A write whose answer was lost is never sent again by itself. The host may have applied it. The CLI ends with `write_outcome_unknown`, and the desktop app shows the same. Look at the Task before you repeat it. For `todo add`, look for the Task first. After each such failure the CLI prints how to check that command.
- A route that answers `/health` and then fails requests comes last for a minute, so a half-dead route costs you one wait and not one for every command. `todo remote status` shows until when.
- Each edit names the Version it was made from, on every route. If someone changed the Task in the meantime, the host refuses the edit with a Conflict and changes nothing.

## When a route does not answer

`todo remote status --format json` gives a `code` for each route.

| Code | What it means | What to do |
| --- | --- | --- |
| `timeout` | Nothing answered | Is the host awake? Is Tailscale connected on both computers? Is the firewall rule there? |
| `unreachable` | The name does not resolve, or the connection was refused | Check the address. For the LAN, check the port proxy with `netsh interface portproxy show all`. |
| `host_not_allowed` | The server refuses that name | Add it to `TODO_ALLOWED_HOSTS` and restart `todo-server`. |
| `gateway` | Tailscale Serve answers, `todo-server` does not | Start `todo-server` on the host. |
| `tls` | The certificate was not accepted | Turn on HTTPS Certificates in the admin console, and use the full `.ts.net` name. |
| `not_todo` | Something else answers there | Check the address and the port. |
| `different_server` | A plain HTTP address answers, and it is not the confirmed host | Another computer may have that address now, or the host has a new database. One connection over `https://` confirms the host again. |
| `unconfirmed` | No `https://` route has confirmed the host yet, so this plain HTTP address got nothing | Reach the host once over its `https://` route. |
| `incompatible_contract` | The host runs another major version | Update both computers to the same release. |

`credential: rejected` means the token was revoked or has ended. Issue a new one and run `todo remote token desk` again.

If a command says that the list of remote hosts is damaged or cannot be read, it names the file. Repair it, or move it away and add the host again with `todo remote add`, then `todo remote token` and `todo remote use`. The desktop app asks whether to use this computer or to try again.

## Limits

- **Offline:** without a route there are no Tasks. The Mac keeps no copy of them.
- **Existing Tasks:** Tasks already on the Mac stay in the Mac's own database.
- **Only on the host:** `todo init`, `todo profile create`, `todo reset-passphrase`, `todo profiler …` and the recording commands of `todo diagnostics` refuse a remote host. The `todo server …` commands always act on this computer.
- **Profiler:** it is off while `TODO_ALLOWED_HOSTS` is set, also for commands on the host itself, which then get a 403 with the reason. Start `todo-server` without the variable to use it.
- **Files:** the path of an Attachment or a Snapshot is a path on the host. The desktop app does not open it from another computer.
- **Mac as the host:** `todo server install` does not pass on `TODO_ALLOWED_HOSTS`, so start `todo-server` yourself with the variable set.
- **Cloudflare Tunnel** is not supported yet.

## Undo

On the Mac, `todo remote remove desk` forgets the host, its routes and its credentials. If it was the default, commands use the Mac again. In the desktop app, Remove host does the same for the app's own list.

On the host, in PowerShell. The Session from step 1.6 has ended by now, so log in first:

```powershell
todo login --profile work
todo token list --profile work
todo token revoke macbook --profile work
tailscale serve --https=443 off
[Environment]::SetEnvironmentVariable("TODO_ALLOWED_HOSTS", $null, "User")
```

Revoke the token of the desktop app the same way. If the host should no longer run the server by itself, remove the scheduled task and stop the server, which also makes it forget the allowed names:

```powershell
Unregister-ScheduledTask -TaskName "todo-server" -Confirm:$false
Stop-Process -Name todo-server
```

As Administrator, if you added the LAN route:

```powershell
netsh interface portproxy delete v4tov4 listenaddress=192.168.1.20 listenport=4311
Remove-NetFirewallRule -DisplayName "Todo on the LAN"
```
