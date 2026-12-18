# System Viewer

Created by **Shahab Younas** ([@shahabyounas](https://github.com/shahabyounas)).

A dashboard for your Mac that shows memory, CPU, devices and every AI coding agent running on it (Claude Code, Codex, Aider, Ollama and others). Watch your agents as robots in the **Agent playground**, see which ones are working, and open the dashboard in the app window or in your web browser.

System Viewer is **free and open source** under the [MIT License](LICENSE): anyone can use it, change it and share it. Everything stays on your Mac. There is no account, no telemetry and no cloud service, and it does not need administrator rights.

## Quick start

### 1. Install the tools (once)

You need a Mac with **Apple silicon** (M1 or later) and **macOS 13** or later.

```sh
xcode-select --install                                           # Apple's command-line tools
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh   # Rust, from rustup.rs
```

Open a new Terminal window after installing Rust.

### 2. Get the code

```sh
git clone https://github.com/shahabyounas/systemviewer.git
cd systemviewer
```

### 3. Start it

**In your web browser:**

```sh
make browser
```

This builds the app and opens the dashboard in your default browser. The first build takes a minute or two. Leave Terminal open while you use the page, and press **Ctrl-C** to stop.

**As a Mac app:**

```sh
make run
```

This opens the System Viewer window. Click **Open in browser** in its toolbar to see the same dashboard in your browser too. The built app is at `dist/System Viewer.app`; you can drag it to your Applications folder.

### 4. Use it

| Tab | What you see |
| --- | --- |
| **Overview** | Memory, CPU, the apps using them most, and health warnings with steps to fix them. |
| **Devices** | Graphics, storage, network, displays, Bluetooth and battery. |
| **AI Activity** | Every AI agent and local model running, how busy it is and who it talks to. Click **Playground** to watch them. |

In the **Agent playground**:

- **My agents** shows your real running agents as robots. Choose how many to show (5 to 100); the most active come first. Purple robots are working, blue ones worked recently, grey ones are idle. Click a robot to see what it is doing, double-click it for detail.
- **Simulation** lets you try 5 to 100 pretend agents in scenarios such as Team job or One approver, to see how agents queue, wait and recover from failures. Nothing real runs.
- **Guided demo** walks through how a request moves between agents, step by step.
- **Local AI** sends a note to a model running in [Ollama](https://ollama.com) on your Mac, if you have it.

No agents running? Start one (for example `claude` in another Terminal) and it appears within a few seconds.

### Troubleshooting

- **"This browser session has expired"**: the app was restarted. Run `make browser` again, or click **Open in browser** in the app, and use the new tab.
- **"System Viewer is not running"**: start it again with `make browser` or `make run`.
- **macOS asks whether System Viewer may accept incoming connections**: choose Deny. Your browser still connects, because everything runs on this Mac.
- **`cargo: command not found`**: open a new Terminal window after installing Rust, or run `source "$HOME/.cargo/env"`.

## Explore the Mac

- **Memory** shows 256 blocks, each representing 1/256 of installed RAM. Hover over a color or label to highlight it. Open the info button for definitions.
- **CPU usage** shows user and kernel activity over the last minute. Each vertical bar beside the total represents one logical processor. Click the bars or choose **Cores** to compare percentages. Hover over the graph to inspect a reading.
- **Applications** groups processes by their outermost app bundle name. Click an app name to see its processes. **Processes** also includes background services and standalone executables visible to macOS.
- Click **CPU** or **Memory** to rank the table. Scroll for additional rows. Choose **Top 10**, **Top 10%** (rounded up), or **All**. Search by name or process ID. Each bar compares its row to the largest visible value in the same column.
- **Pause** freezes the display. Resuming starts a fresh history. Refresh every 1, 2 or 5 seconds.

## Devices

Choose **Devices** at the top, then select a tile. The live graphs and counters use the same sampling interval as Overview. The hardware inventory refreshes in the background once a minute. Click **Refresh** after attaching a device. **System Information** opens Apple's detailed report for additional OS and hardware information.

- **Graphics** shows a utilization chart per GPU, core count, Metal support, renderer and tiler activity, memory counters and associated displays. On Apple silicon, graphics uses the same physical memory as the CPU. Driver support varies. A dash means a reading is missing or still waiting for the next sample.
- **Network** lists local adapters, bridges, tunnels, loopback and other interfaces. Filter by hardware port, active link or virtual interface. Expand a row for IPv4, IPv6 and link addresses, MTU, packet counts, traffic totals and cumulative errors. The tile shows incoming traffic on the primary interface. One transfer can cross several interfaces, so adding their rates can double count traffic. The app does not scan the network or capture packets.
- **Storage** lists disks, disk images and APFS containers, including disks with unmounted partitions. Expand rows for connections, read and write totals, operations, errors, S.M.A.R.T. status and child volumes. Switch to **All partitions** or **Mounted volumes** for paths, file systems and capacity. Mounted network shares are included. APFS volumes can share space, so their capacities overlap.
- **Hardware** shows battery charge, maximum capacity, cycle count and condition where supported. The inventory covers displays, audio, cameras, USB, Thunderbolt, connected Bluetooth devices, card readers, PCI, FireWire and printers when macOS reports them.

## AI Activity

**Agents running** estimates the number of local agent launches. **Active now** counts launches that showed measurable local work in the last sample. The CPU and memory totals include their children, even if the list is filtered. For example, three separate Claude Code terminal processes count as three agents. A Codex supervisor and its directly attached Codex worker count as one. A runtime can host multiple sessions, so macOS process counts cannot establish the number of logical agents or remote tasks.

Select a row to see the executable, terminal or parent, process ID, elapsed time, child processes, activity and resource use. Typical capabilities describe the tool in general. An individual agent's actual permissions depend on its configuration. **⌘F** searches by name or PID.

- **Agents** shows each recognized launch, including quiet processes. Recognized executables include Codex, Claude Code, GitHub Copilot, Cursor Agent, Gemini CLI and OpenCode.
- **Track process** lets you label another running process, such as a custom Python or Node agent. Labels apply to that PID and start time only and are forgotten after exit or restart. **Stop tracking** removes a label without stopping the process.
- **All AI processes** also includes desktop apps, model servers, background helpers and macOS services. These do not increase the agent count on their own. Expand Ollama to see [loaded models](https://docs.ollama.com/api/ps) when available.

| Activity | What was observed |
| --- | --- |
| Active | At least 2% of one CPU core, 1 KB/s combined send and receive, or evidence of a child starting or finishing |
| Recent | Activity within the previous 15 seconds, now below the thresholds |
| Quiet | Processes are present with little observable local work |
| Measuring | Waiting for comparable readings |

Each strip covers the past minute. Hover over a mark to inspect its time and CPU reading. A child event takes precedence over network traffic, then CPU. Some short tasks can finish between samples. Background updates can trigger readings. Generic interpreters, remote jobs and browser-based agents can be invisible. CPU above 100% indicates use of more than one core. Resident memory can count shared pages multiple times.

## Agent playground

Select **AI Activity → Playground**, or expand an agent and choose **Explore live map**. **⌘F** jumps to the search or text field of the current mode.

- **My agents** shows the AI agents running on this Mac as robots, grouped by tool. Choose how many to show, from 5 to 100, with the slider, the number field or the presets. The most active agents come first, a search shows every match, and the agent you selected always stays on the map. A purple robot is working now, a blue one worked in the last 15 seconds and a sleeping grey one is idle. The arc under a robot shows its CPU use. The line above the map says how many agents are running and working, which one is busiest and whether agents are connected to each other. Click a robot to see what it is doing, where it was started, its helpers and who it talks to. Double-click it, or press Enter, to open **Focus** with its parent, child processes and TCP connections. Under **More**, **Track another process** adds a custom agent and **Show IP addresses** reveals peer addresses, which stay hidden by default (loopback appears as localhost). A link between agents requires both matching ends of a TCP socket. Two connections to the same server are insufficient. Process ancestry alone does not confirm a conversation. If the connection scan is still running or fails, the view says so rather than reporting no connections. The viewer cannot see encrypted messages, private prompts, permissions or communication through files, pipes and other unobserved channels. While readings are paused, the playground says so.
- **Simulation** is a practice area with 5 to 100 scripted robots, clearly marked Simulated. They are not agents on your Mac. Choose what they do (**Team job**, **Assembly line**, **Write & review** or **One approver**) and how many, then press Run. The line above the map explains what is happening, such as which robot is the bottleneck. Robots show six states: working, waiting, stuck, down, idle and done. Click a state to highlight those robots, or click a robot to see its task and inbox, follow its activity or make it fail. **More** holds step, speed, random failures, shared tools, the seed and search. The same seed and settings always replay the same run. Nothing runs outside the window.
- **Guided demo** is a five-role scripted example. Edit the note, then click **Run** or **Step**, or go **Back** one message. Edits made during a run apply on the next run. The planner delegates a review, the text tool calculates word counts and keywords, and a mock service acknowledges the draft. Turn off delegation, text analysis or the mock API to change the route. An arrow shows each message from its sender to its receiver. This mode never calls other programs or sends data off the Mac.
- **Local AI** uses one already-loaded Ollama model for a planner and a reviewer. Enter a task and choose **Send to Ollama**. The planner drafts a response and the reviewer receives the request and draft. The conversation appears in order, and both replies are labelled as model output. **Stop**, or leaving the mode, cancels the running request. These roles have no tools or access to monitored agents through System Viewer. The app never downloads a model. If none is loaded, use the Simulation or the Guided demo.

Monitoring reads selected executable paths and system-reported metadata. It does not read command arguments, chat logs, environment variables or packet contents. While AI Activity is visible, nettop supplies per-process byte totals and lsof lists established TCP endpoints for monitored agent processes. The lsof scan and the Ollama model check run in the background at most every two and five seconds, so they never delay a refresh. The status shows **Live · slow** when collecting a sample takes longer than the refresh interval. Network detail can include private IP addresses. Missing readings appear as dashes.

When Ollama is detected, the app checks `127.0.0.1:11434/api/ps` at most every five seconds during monitoring. Local AI rechecks the model before each [chat request](https://docs.ollama.com/api/chat). It only offers models reporting positive size without a cloud name or remote marker. Both requests use the fixed loopback address and bypass proxies and redirects. Stopping or leaving a conversation cancels the request in progress. Any app on the Mac can listen on port 11434, so use a trusted local Ollama server.

## System health

Click **View steps** in the banner to investigate an active warning. The highest priority warning appears first, followed by the other active checks. Each check includes its current reading, practical steps and prevention tips. When there are no alerts, **View checks** opens the same guide. Shortcuts can show the CPU cores or sort the table by CPU or memory. They never stop a task, delete a file or change Mac settings.

Amber indicates a warning and red indicates a critical condition. macOS supplies memory pressure, thermal state and battery condition. Drives can report their own health. Numeric thresholds are app defaults that help identify possible bottlenecks. Sustained CPU or GPU usage can be expected during an intensive job.

| Check | Warning condition |
| --- | --- |
| Memory pressure | macOS reports warning or critical pressure |
| Thermal state | macOS reports serious or critical thermal state |
| Overall CPU | At least 85% busy for 15 seconds |
| Individual cores | The same logical core is at least 95% busy for 30 seconds |
| Kernel CPU | System work uses at least 40% of total CPU for 20 seconds |
| System load | Both the 1-minute and 5-minute averages exceed the number of logical cores |
| Swap activity | Estimated outgoing pages represent at least 4 MB/s for 15 seconds |
| Startup disk | Less than 10 GB available on the data volume, critical below 2 GB |
| Graphics | The same GPU is at least 95% busy for 30 seconds |
| Network | The same interface averages at least one send or receive error per second in every sample interval for 10 seconds |
| Drive errors | A new read or write error stays flagged for one minute. A reported S.M.A.R.T. failure is critical |
| Battery, if present | A battery service condition or 15% charge or less while running on battery power |

Alerts update while the app is sampling. Resuming after a pause or a gap longer than eight seconds resets the duration checks. The swap rate uses the change in the kernel's swapped-out page count and the hardware page size. It estimates memory movement before compression. Startup disk space counts currently available blocks and can differ from storage estimates that include purgeable content.

For a battery or drive warning, see Apple's guides to [checking battery health](https://support.apple.com/guide/mac-help/check-the-condition-of-your-computers-battery-mh20865/mac) and [checking a storage device](https://support.apple.com/guide/disk-utility/repair-a-storage-device-dskutl1040/mac).

Apple describes how to interpret [memory pressure](https://support.apple.com/en-gb/guide/activity-monitor/actmntr34865/mac) and [CPU activity](https://support.apple.com/en-gb/guide/activity-monitor/actmntr43452/mac). For heat or space concerns, see Apple's guidance on [thermal state](https://developer.apple.com/documentation/foundation/processinfo/thermalstate-swift.enum), [ventilation](https://support.apple.com/en-gb/101576), [kernel_task](https://support.apple.com/en-us/102172) and [storage management](https://support.apple.com/en-gb/102624).

## Reading the numbers

The memory map shows usage proportions. It never inspects the contents of memory. Memory, transfers and alert thresholds use powers of 1024. Disk capacities in Devices use powers of 1000. App memory is an estimate based on anonymous pages minus purgeable pages. Wired and compressed figures use resident page counts. The remaining RAM includes reclaimable cache. Pressure comes from macOS when available. Swap is disk space and is separate from RAM.

The table reports resident memory (RSS). Shared pages may be counted in several processes. Grouped app totals can therefore exceed the app memory category. The table uses 100% CPU per logical core, so a multithreaded process can exceed 100%. The main CPU chart combines all cores on a 0–100% scale. A dash means an initial or missing sample. Sampling boundaries and short-lived processes can cause differences between table totals and host metrics.

## Use it in a web browser

Everything in the app, including Overview, Devices, AI Activity and the playground, also works in a web browser on the same Mac.

- In the app, click **Open in browser** in the toolbar, or choose **System Viewer → Open in Browser** (⌘B). Your default browser opens the dashboard.
- To skip the app window, run `make browser`, or run `"System Viewer.app/Contents/MacOS/SystemViewer" --browser` from Terminal. Add `--no-open` to print the address without opening a browser.
- The app keeps serving the browser after you close its window. Choose **Stop Browser Access** or quit the app to stop it. The page then shows that System Viewer is not running.

Browser access is for the person using this Mac. Each person who wants to see their own agents runs System Viewer on their own Mac. The server listens only on 127.0.0.1, at port 47811 when it is free, so other computers cannot connect. Each launch creates a new secret key, which the app passes to the browser in the address fragment. The page keeps the key for this site and sends it with every request, and the server refuses requests without it. The server also refuses requests from other websites or addressed to another host name, which blocks cross-site requests and DNS rebinding. It serves only the dashboard's own files and sends a strict Content Security Policy. If several windows or tabs are open, they share each sample. If macOS asks whether System Viewer may accept incoming connections, you can deny it: the browser on the same Mac still connects.

## Build and check

See [Quick start](#quick-start) for setup. Use Xcode command-line tools and a current stable Rust toolchain. Node.js 18 or later is used only for the JavaScript tests. Quit the app before replacing its bundle.

```sh
make run
make test
```

`make build` produces a locally signed bundle for the Mac running the build. `cargo run --example snapshot` prints one Rust sample to the terminal. It includes process names and IDs, terminal identifiers, network addresses and mount paths, so review it before sharing.

## Implementation

- `src/mac.rs` reads Mach CPU and VM counters, sysctl values, load averages and process data. It uses the system ps executable to include protected daemons and libproc for precise CPU timing where permitted. It never requests command arguments or environment variables.
- `src/lib.rs` computes deltas, handles PID reuse and returns a JSON snapshot.
- `src/devices.rs` groups interface addresses and reads 64-bit traffic counters and mounted file systems.
- `macos/` provides the Swift AppKit window, thermal state, app icons and a local WebKit bridge. `WebServer.swift` serves the same dashboard and requests to a browser on this Mac, and `ui/browser-bridge.js` connects the page to it. `Devices.swift` queries IOKit, Metal and SystemConfiguration. `Inventory.swift` reads selected fields from macOS diskutil and system_profiler on a separate queue.
- `macos/Activity.swift` supplies optional local traffic and model readings. `ui/ai.js` contains the process matching rules, activity thresholds and history. `ui/ai-view.js` renders the dashboard. `ui/playground.js` manages the live map, guided demo and optional local conversation. `ui/swarm.js` is the deterministic swarm simulation and lane layout, `ui/graph-canvas.js` draws agents as robots on a canvas and `ui/swarm-view.js` connects the Swarm controls.
- `ui/` contains plain JavaScript, CSS and SVG. `devices.js` computes per-device rates, `health.js` evaluates the checks and `guidance.js` displays advice and investigation shortcuts. Chart history stays in memory for up to one minute. The app has no metrics server or telemetry upload.

This version monitors one Mac. A future multi-machine version could reuse the Rust sampler, add a host ID and timestamp, and send aggregate metrics to an authenticated collector. Keep process names local unless detailed remote inspection is explicitly needed.

## Author

System Viewer was created by **Shahab Younas**.

- GitHub: [@shahabyounas](https://github.com/shahabyounas)
- Questions, bugs and ideas: [open an issue](https://github.com/shahabyounas/systemviewer/issues)

## Contributing

Contributions are welcome. Open an [issue](https://github.com/shahabyounas/systemviewer/issues) to report a bug or suggest an idea, or fork the repository and send a pull request. Before sending one, run `make test` and check that it passes.

## License

System Viewer is released under the [MIT License](LICENSE). You may use, copy, change and share it, including in commercial work, as long as you keep the copyright and license notice.
