"use strict";

/**
 * @file tests/helpers/fan-laptop.js
 * @description Writes the files of a made-up laptop, for the tests of
 *   `bin/diagnose-fans.sh`. That script watches the laptop through its
 *   `/proc` and `/sys` files. This file writes made-up copies of them
 *   from a scene of `tests/helpers/fan-scene.js`. Each call writes them
 *   for one end of the watch.
 *
 *   Each file holds what the system's file of that name holds, in the
 *   same form. So the script reads it as it reads the real one. Under
 *   `/proc` go the processes, each with its control group. There too go
 *   the processor's time counts, the disks' counts and the lid. Under
 *   `/sys` goes the rest, such as the sensors, the screens and the
 *   batteries.
 *
 *   It is a file of its own to keep `tests/helpers/fan-scene.js` within
 *   this project's limit. That limit is 500 lines of code a file.
 */

const fs = require("node:fs");
const path = require("node:path");

/**
 * Writes a file, making the folders it needs.
 * @param {string} file  The file's path.
 * @param {string} content  What it holds.
 */
function put(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/**
 * Writes the made-up laptop's `/proc` files for one end of the watch.
 * @param {string} proc  The folder that stands for `/proc`.
 * @param {object} scene  The scene.
 * @param {number} end  0 for the start of the watch, 1 for its end.
 */
function writeProc(proc, scene, end) {
  const threads = Array.from(
    { length: scene.threads },
    (_, i) => `cpu${i} 0 0 0 0 0 0 0 0 0 0\n`,
  );
  if (!scene.noProcStat) {
    put(
      path.join(proc, "stat"),
      `cpu  ${scene.cpu[end].join(" ")} 0 0\n${threads.join("")}intr 0\nctxt 0\n`,
    );
  }
  put(path.join(proc, "uptime"), `${scene.uptime[end].toFixed(2)} 0.00\n`);
  put(
    path.join(proc, "diskstats"),
    scene.disks
      .map(
        (d) =>
          `259 0 ${d.name} 10 0 ${d.read[end]} 0 20 0 ${d.written[end]} 0 0 0 0\n`,
      )
      .join(""),
  );
  for (const p of scene.processes) {
    const ticks = p.ticks[end];
    if (ticks === null) continue;
    const flags = p.kernel ? 2097216 : 4194304;
    const utime = Math.ceil(ticks / 2);
    const stat = `${p.pid} (${p.comm}) S 1 ${p.pid} ${p.pid} 0 -1 ${flags} 0 0 0 0 ${utime} ${ticks - utime} 0 0 20 0 1 0 ${p.start ?? 1000} 0 0 0\n`;
    put(path.join(proc, String(p.pid), "stat"), stat);
    put(path.join(proc, String(p.pid), "cgroup"), `0::${p.group}\n`);
  }
  put(
    path.join(proc, "acpi", "button", "lid", "LID0", "state"),
    `state:      ${scene.lid}\n`,
  );
}

/**
 * Writes one sensor folder, as the system gives it under `class/hwmon/`.
 * @param {string} dir  The folder.
 * @param {string} name  The part's name.
 * @param {Array<{file: string, value: string|number}>} files  The files
 *   in it, by name, and what each holds.
 */
function writeHwmon(dir, name, files) {
  put(path.join(dir, "name"), `${name}\n`);
  for (const { file, value } of files) put(path.join(dir, file), `${value}\n`);
}

/**
 * Writes the made-up laptop's sensors for one end of the watch.
 * @param {string} sys  The folder that stands for `/sys`.
 * @param {object} scene  The scene.
 * @param {number} end  0 for the start of the watch, 1 for its end.
 */
function writeSensors(sys, scene, end) {
  const hwmon = path.join(sys, "class", "hwmon");
  writeHwmon(path.join(hwmon, "hwmon0"), "system76_acpi", [
    ...scene.fanTemps.flatMap((t, i) => [
      { file: `temp${i + 1}_input`, value: t.milli[end] },
      { file: `temp${i + 1}_label`, value: t.label },
    ]),
    ...scene.fans.flatMap((f, i) => [
      { file: `fan${i + 1}_input`, value: f.rpm[end] },
      { file: `fan${i + 1}_label`, value: f.label },
      { file: `pwm${i + 1}`, value: f.pwm[end] },
    ]),
  ]);
  writeHwmon(path.join(hwmon, "hwmon1"), "coretemp", [
    { file: "temp1_input", value: scene.packageTemp[end] },
    { file: "temp1_label", value: "Package id 0" },
    { file: "temp1_crit", value: scene.packageCrit },
    { file: "temp2_input", value: 60000 },
    { file: "temp2_label", value: "Core 0" },
  ]);
  for (const part of scene.parts) {
    const dir = path.join(hwmon, part.dir);
    if (!fs.existsSync(dir)) {
      writeHwmon(dir, part.name, []);
      if (part.device) {
        const device = path.join(
          sys,
          "devices",
          "virtual",
          "nvme",
          part.device,
        );
        fs.mkdirSync(device, { recursive: true });
        fs.symlinkSync(device, path.join(dir, "device"));
      }
    }
    const n = part.sensor ?? 1;
    if (part.unreadable) {
      fs.mkdirSync(path.join(dir, `temp${n}_input`));
      continue;
    }
    const files = [{ file: `temp${n}_input`, value: part.milli[end] }];
    if (part.label) files.push({ file: `temp${n}_label`, value: part.label });
    if (part.max) files.push({ file: `temp${n}_max`, value: part.max });
    if (part.crit) files.push({ file: `temp${n}_crit`, value: part.crit });
    for (const { file, value } of files)
      put(path.join(dir, file), `${value}\n`);
  }
}

/**
 * Writes the made-up laptop's `/sys` files for one end of the watch.
 * @param {string} sys  The folder that stands for `/sys`.
 * @param {object} scene  The scene.
 * @param {number} end  0 for the start of the watch, 1 for its end.
 */
function writeSys(sys, scene, end) {
  writeSensors(sys, scene, end);
  const cpu = path.join(sys, "devices", "system", "cpu");
  for (let i = 0; i < scene.threads; i += 1) {
    put(
      path.join(cpu, `cpu${i}`, "cpufreq", "scaling_cur_freq"),
      `${scene.speeds[end][i]}\n`,
    );
    put(
      path.join(cpu, `cpu${i}`, "cpufreq", "cpuinfo_max_freq"),
      `${scene.topSpeeds[i]}\n`,
    );
    put(
      path.join(
        cpu,
        `cpu${i}`,
        "thermal_throttle",
        "package_throttle_total_time_ms",
      ),
      `${scene.throttleMs[end]}\n`,
    );
  }
  put(
    path.join(cpu, "cpu0", "cpufreq", "energy_performance_preference"),
    `${scene.epp}\n`,
  );
  put(path.join(cpu, "intel_pstate", "no_turbo"), `${scene.noTurbo}\n`);
  put(path.join(cpu, "intel_pstate", "max_perf_pct"), `${scene.maxPerfPct}\n`);
  put(
    path.join(sys, "firmware", "acpi", "platform_profile"),
    `${scene.platformProfile}\n`,
  );
  const thermal = path.join(sys, "class", "thermal");
  put(path.join(thermal, "cooling_device0", "type"), "Processor\n");
  put(path.join(thermal, "cooling_device0", "cur_state"), "0\n");
  put(path.join(thermal, "cooling_device1", "type"), "TCC Offset\n");
  put(
    path.join(thermal, "cooling_device1", "cur_state"),
    `${scene.tccOffset}\n`,
  );
  const pci = path.join(sys, "bus", "pci", "devices");
  put(path.join(pci, "0000:00:02.0", "vendor"), "0x8086\n");
  put(path.join(pci, "0000:00:02.0", "class"), "0x030000\n");
  if (scene.gpuStatus !== null) {
    put(path.join(pci, "0000:02:00.0", "vendor"), "0x10de\n");
    put(path.join(pci, "0000:02:00.0", "class"), "0x030000\n");
    put(
      path.join(pci, "0000:02:00.0", "power", "runtime_status"),
      `${scene.gpuStatus}\n`,
    );
    put(path.join(pci, "0000:02:00.1", "vendor"), "0x10de\n");
    put(path.join(pci, "0000:02:00.1", "class"), "0x040300\n");
  }
  const drm = path.join(sys, "class", "drm");
  for (const [card, driver] of Object.entries(scene.drivers)) {
    const target = path.join(sys, "bus", "pci", "drivers", driver);
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(path.join(drm, card, "device"), { recursive: true });
    fs.symlinkSync(target, path.join(drm, card, "device", "driver"));
  }
  for (const s of scene.screens) {
    put(path.join(drm, `${s.card}-${s.connector}`, "status"), `${s.status}\n`);
    put(
      path.join(drm, `${s.card}-${s.connector}`, "enabled"),
      `${s.enabled}\n`,
    );
  }
  const supply = path.join(sys, "class", "power_supply");
  put(path.join(supply, "AC", "type"), "Mains\n");
  put(path.join(supply, "AC", "online"), `${scene.acOnline}\n`);
  put(path.join(supply, "BAT0", "type"), "Battery\n");
  put(path.join(supply, "BAT0", "capacity"), `${scene.battery.capacity}\n`);
  put(path.join(supply, "BAT0", "status"), `${scene.battery.status}\n`);
  put(path.join(supply, "mouse-battery", "type"), "Battery\n");
  put(path.join(supply, "mouse-battery", "scope"), "Device\n");
  put(path.join(supply, "mouse-battery", "capacity"), "40\n");
  put(path.join(supply, "mouse-battery", "status"), "Discharging\n");
  for (const [group, usage] of Object.entries(scene.groups)) {
    put(
      path.join(sys, "fs", "cgroup", group, "cpu.stat"),
      `usage_usec ${usage[end]}\nuser_usec 0\nsystem_usec 0\n`,
    );
  }
}

/**
 * Writes the made-up laptop's `/proc` and `/sys` files for one end of the
 * watch. They go in the folders `proc/` and `sys/`, inside the folder
 * given.
 * @param {string} folder  The folder, such as the sandbox's `fan-before/`.
 * @param {object} scene  The scene.
 * @param {number} end  0 for the start of the watch, 1 for its end.
 */
function writeLaptop(folder, scene, end) {
  writeProc(path.join(folder, "proc"), scene, end);
  writeSys(path.join(folder, "sys"), scene, end);
}

module.exports = { put, writeLaptop };
