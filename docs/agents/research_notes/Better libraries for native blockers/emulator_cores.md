# Better emulator cores and frontend libraries for LATCH's native Emulator node (late 2026)

Research date 2026-12-20. Not legal advice. Follows on from `Native routes for browser only nodes/emulator_live2d.md` section A, and corrects it where noted.

How this was gathered:
- **Licences** come from the `license` field of each core's `.info` file in libretro-core-info, cloned 2026-12-20 (last commit 2026-12-13), cross-checked against the upstream LICENSE file where it mattered.
- **Platform availability** comes from the libretro buildbot nightly index pages fetched 2026-12-20. "Y" means a `<core>_libretro.*.zip` was listed in `nightly/<platform>/latest/`.
- **Accuracy numbers** come from the Emulation General wiki (raw wikitext), which is community-edited. Its licence column was wrong in at least two rows (jgenesis, RustyNES; see below), so treat its numbers as indicative.

Sources used throughout:
- [libretro-core-info repo](https://github.com/libretro/libretro-core-info) (per-core files at `https://github.com/libretro/libretro-core-info/blob/master/<core>_libretro.info`)
- Buildbot indexes: [macOS arm64](https://buildbot.libretro.com/nightly/apple/osx/arm64/latest/), [Windows x64](https://buildbot.libretro.com/nightly/windows/x86_64/latest/), [Linux x64](https://buildbot.libretro.com/nightly/linux/x86_64/latest/), [Linux aarch64](https://buildbot.libretro.com/nightly/linux/aarch64/latest/), [Linux armhf](https://buildbot.libretro.com/nightly/linux/armhf/latest/)
- [EmulatorJS cores list](https://emulatorjs.org/docs4devs/cores)

## Q0. The per-system answer: the best bundleable core for every EmulatorJS system

### Takeaway
Every system EmulatorJS supports has a bundleable libretro core (GPL, LGPL, MPL, zlib, MIT, BSD, Apache or AGPL) built on all four LATCH desktop targets, with one exception: **3DO**, whose only libretro cores are FreeDO-derived and forbid commercial use. Two more need care:
- **Arcade:** current MAME (GPLv2+) is bundleable but heavy.
- **32X:** BlastEm, a GPLv3 core on the buildbot, has a 32x extension, but its 32X support is unverified. jgenesis has a GPLv3 32X core, but it is experimental and not on the buildbot.

The non-commercial EmulatorJS defaults (snes9x, genesis_plus_gx, picodrive, mame2003/mame2003_plus, fbneo/fbalpha2012, opera) all have bundleable replacements except opera.

### Cited Findings

**EmulatorJS's current system → core map** (late 2026):
- 3DO: opera
- Arcade: fbneo; alternatives fbalpha2012_cps1, fbalpha2012_cps2, same_cdi
- Atari: 2600 stella2014, 5200 a5200, 7800 prosystem, Jaguar virtualjaguar, Lynx handy
- 3DS: azahar
- ColecoVision: gearcoleco
- Commodore: vice_x64sc, vice_x128, vice_xpet, vice_xplus4, vice_xvic; Amiga puae
- MAME 2003: mame2003, mame2003_plus
- NES: fceumm, nestopia
- N64: mupen64plus_next, parallel-n64
- NDS: melonds, desmume2015, desmume
- Game Boy: gambatte
- GBA: mgba
- PSX: pcsx_rearmed, mednafen_psx_hw
- PSP: ppsspp
- Sega: 32X picodrive; Sega CD / Game Gear / Mega Drive genesis_plus_gx (alternative genesis_plus_gx_wide); Master System smsplus; Saturn yabause
- SNES: snes9x, bsnes
- Virtual Boy: beetle_vb
- Others: pce mednafen_pce, pcfx mednafen_pcfx, ngp mednafen_ngp, ws mednafen_wswan, dos dosbox_pure
- Dolphin is listed as unavailable.

Source: [EmulatorJS cores](https://emulatorjs.org/docs4devs/cores)

**Bundleable pick per system.** The licence is from core-info. Buildbot columns are macOS arm64 / Windows x64 / Linux x64 / Linux aarch64 ([buildbot](https://buildbot.libretro.com/nightly/), [core-info](https://github.com/libretro/libretro-core-info)).

| System | Bundleable pick (licence) | mac arm64 / win x64 / lin x64 / lin aarch64 | Other bundleable options | Not bundleable (EmulatorJS default) |
|---|---|---|---|---|
| NES / FDS | nestopia (GPL-2.0+) or mesen2 (GPLv3) | Y/Y/Y/Y both | fceumm (GPL-2.0+), mesen (GPLv3), rustynes (GPLv3+, Rust), tetanes-libretro (MIT/Apache, Rust; not on buildbot) | (fceumm is fine) |
| SNES | mesen2 (GPLv3) or bsnes (GPLv3) | Y/Y/Y/Y both | bsnes_hd_beta (GPLv3; no aarch64), bsnes-jg (GPLv3), bsnes_mercury_* (GPLv3), mesen-s (GPLv3), mednafen_supafaust (GPL-2.0+; **no mac arm64**), jgenesis (GPLv3, experimental) | snes9x, snes9x2010, snes9x2005, chimerasnes (all non-commercial) |
| Game Boy / GBC | gambatte (GPL-2.0-only) or sameboy (MIT) | gambatte Y/Y/Y/Y; sameboy Y/Y/Y/**-** | gearboy (GPLv3), mesen2 (GPLv3), boytacean (Apache-2.0, Rust) | — |
| GBA | mgba (MPL-2.0) | Y/Y/Y/Y | gpsp (GPLv2, fast), skyemu (MIT), boytacean (Apache-2.0) | — |
| Mega Drive / Genesis | blastem (GPL-3.0+) | Y/Y/Y/Y | clownmdemu (**AGPLv3**), jgenesis (GPLv3, experimental) | genesis_plus_gx, genesis_plus_gx_wide (non-commercial) |
| Sega CD | blastem (GPL-3.0+; core-info lists cue/toc/iso/chd) or clownmdemu (AGPLv3) | Y/Y/Y/Y | jgenesis (GPLv3) | genesis_plus_gx |
| 32X | jgenesis (GPLv3, experimental, not on buildbot) | -/-/-/- | blastem lists `32x` among its extensions (verify) | picodrive ("MAME" licence) |
| Master System / Game Gear / SG-1000 | gearsystem (GPL-3.0+) | Y/Y/Y/Y | smsplus (GPLv2; EmulatorJS's SMS default, fine), blastem, mesen2 | genesis_plus_gx (GG default) |
| Arcade | mame (GPLv2+, current) | Y/Y/Y/Y | geolith (BSD-3-Clause + MIT; Neo Geo AES/MVS) Y/Y/Y/Y; neocd (LGPLv3; Neo Geo CD) | fbneo, fbalpha2012* (non-commercial), mame2003, mame2003_plus, mame2010 ("MAME" non-commercial) |
| 3DO | **none** | — | — | opera ("LGPL/Non-commercial") |
| N64 | mupen64plus_next (core-info: GPLv2) | Y/Y/Y/Y | parallel_n64 (GPLv2; mac arm64 build dated 2026-12-03) | — |
| PSX | swanstation (GPLv3) or pcsx_rearmed (GPLv2) | Y/Y/Y/Y | mednafen_psx_hw (GPLv2) | — |
| PSP | ppsspp (GPLv2) | Y/Y/Y/Y | — | — |
| NDS | melondsds (GPLv3+) or melonds (GPL-3.0+) | Y/Y/Y/Y | desmume (GPLv2); desmume2015 has no mac arm64 | — |
| 3DS | azahar (GPL-3.0+) | Y/Y/Y/**-** | citra (GPLv2+) | — |
| Saturn | mednafen_saturn (GPL-2.0+) | Y/Y/Y/Y | yabause (GPL-2.0+), kronos (GPLv2; no mac arm64) | — |
| Virtual Boy | mednafen_vb (GPL-2.0+) | Y/Y/Y/Y | — | — |
| PC Engine / TG-16 / CD | mednafen_pce (GPL-2.0+) | Y/Y/Y/Y | mednafen_pce_fast (GPLv2), geargrafx (GPLv3), mesen2 | — |
| PC-FX | mednafen_pcfx (GPL-2.0+) | Y/Y/Y/Y | — | — |
| Neo Geo Pocket | mednafen_ngp (GPL-2.0+) | Y/Y/Y/Y | — | — |
| WonderSwan | mednafen_wswan (GPL-2.0+) | Y/Y/Y/Y | mesen2 | — |
| Atari 2600 | stella (GPL-2.0+, current 6.6) | Y/Y/Y/Y | stella2014 (GPLv2) | — |
| Atari 5200 | a5200 (GPL-2.0+) | Y/Y/Y/Y | atari800 (GPL-2.0+) | — |
| Atari 7800 | prosystem (GPL-2.0+) | Y/Y/Y/Y | — | — |
| Lynx | handy (zlib) | Y/Y/Y/Y | holani (GPLv3, Rust), gearlynx (GPLv3), mednafen_lynx (zlib/GPLv2) | — |
| Jaguar | virtualjaguar (GPLv3) | Y/Y/Y/Y | — | — |
| ColecoVision | gearcoleco (GPLv3) | Y/Y/Y/Y | bluemsx (GPLv2) | — |
| C64 / C128 / PET / Plus/4 / VIC-20 | vice_* (GPLv2) | Y/Y/Y/Y (x64sc, x128, xpet, xplus4, xvic) | — | — |
| Amiga | puae (GPL-2.0-only) | Y/Y/Y/Y | — | — |
| DOS | dosbox_pure (GPLv2) | Y/Y/Y/Y | — | — |
| CD-i (EmulatorJS "arcade" alt) | same_cdi (GPLv3) | Y (mac build 2026-11-25)/Y/Y/Y | — | — |

**Buildbot coverage.** Counts are `*_libretro.*.zip` entries on 2026-12-20:
- apple/osx/arm64: 250
- windows/x86_64: 265
- linux/x86_64: 269
- linux/aarch64: 254
- linux/armhf: 109, most of them dated 2020, so effectively stale
- linux/armv7-neon-hf: 89
- `linux/arm64` doesn't exist; the aarch64 directory is `linux/aarch64`.

Source: [buildbot nightly](https://buildbot.libretro.com/nightly/)

**Licence fields worth noting** ([core-info](https://github.com/libretro/libretro-core-info)):
- opera: "LGPL/Non-commercial"
- mame2003_plus: "MAME Noncommercial"
- picodrive: "MAME"
- clownmdemu: "AGPLv3"
- geolith: "BSD-3-Clause, MIT"
- mupen64plus_next: "GPLv2"

### Inferences
- **Correction to the earlier note.** The earlier note listed mupen64plus_next as GPLv3; core-info says GPLv2. Its "Master System: smsplus, not listed" entry is also resolved: smsplus is GPLv2, so EmulatorJS's SMS default is already bundleable.
- **On a Pi (Linux aarch64), avoid** the cores with no aarch64 build: bsnes_hd_beta, sameboy and azahar. On macOS arm64, avoid mednafen_supafaust, kronos and desmume2015.
- **A small default set covers most systems:** mesen2 (NES/SNES/GB/GBC/PCE/SMS/GG/WonderSwan, one GPLv3 core), blastem (MD/Sega CD), mgba, plus the mednafen family. That shrinks the bundle and the GPL-compliance manifest.
- **3DO is the only system with no bundleable route.** Drop it from the native bundle, or make it a user-initiated download of opera.

### Gaps
- I didn't verify BlastEm's 32X support. The 32x extension comes from its `.info` only.
- I didn't verify whether the libretro blastem core runs Sega CD discs in practice. The cue/chd extensions in its `.info` suggest so.
- Per-core speed on a Raspberry Pi 5 isn't covered here (see Q1).
- I didn't check whether buildbot "stable" release directories carry the same core set as nightly.

## Q1. SNES: snes9x's exact licence; bsnes / bsnes-hd / bsnes-mercury, Mesen2 / Mesen-S; which run well on a Pi 5

### Takeaway
- **snes9x** is explicitly non-commercial and freeware "for PERSONAL USE only", so don't bundle it.
- **Bundleable SNES cores** are all GPLv3: bsnes (v115), bsnes_hd_beta, bsnes-jg, the bsnes_mercury and bsnes2014 accuracy/balanced/performance variants, mesen-s, and the new **mesen2** core (a libretro port of MesenCE, added to core-info 2026-08-25). mednafen_supafaust is GPL-2.0+.
- Mesen2 upstream (SourMesen) was archived on 2026-06-04. Development continues as **MesenCE** (nesdev-org), which is GPLv3 and active.
- **No measured Pi 5 SNES figures were found.** libretro calls bsnes "best suited to desktop-class systems".

### Cited Findings
- **snes9x licence text.** "Permission to use, copy, modify and/or distribute Snes9x in both binary and source form, for non-commercial purposes, is hereby granted without fee". "Snes9x is freeware for PERSONAL USE only. Commercial users should seek permission of the copyright holders first. Commercial use includes ... charging money for Snes9x or software derived from Snes9x, including Snes9x or derivatives in commercial game bundles". The libretro port's authors add: "(Under no circumstances will commercial rights be given)" — [snes9x LICENSE](https://github.com/snes9xgit/snes9x/blob/master/LICENSE)
- snes9x, snes9x2010, snes9x2005 and chimerasnes are "Non-commercial" in core-info — [core-info](https://github.com/libretro/libretro-core-info)
- bsnes is GPLv3 or later: "Copyright © 2004-2020 byuu et al ... GNU General Public License ... either version 3 of the License, or (at your option) any later version" — [bsnes LICENSE.txt](https://github.com/bsnes-emu/bsnes/blob/master/LICENSE.txt). The bsnes-emu repo was last pushed 2026-12-09 (GitHub API).
- **bsnes core info.** Licence GPLv3, version "115". bsnes_hd_beta: GPLv3, "v112.v12". bsnes_mercury_accuracy: GPLv3, "v094". bsnes-jg: GPLv3, 2.0.0. mesen-s: GPLv3, 0.4.0. mednafen_supafaust: GPL-2.0-or-later, 1.29.0 — [core-info](https://github.com/libretro/libretro-core-info)
- **bsnes-hd upstream** (DerKoun/bsnes-hd) is GPL-3.0, last pushed 2025-12-05 (GitHub API) — [DerKoun/bsnes-hd](https://github.com/DerKoun/bsnes-hd)
- **mesen2 core info.** GPLv3, version 2.2.1, not experimental, `hw_render = false`. Systems: NES/FDS, SNES, Satellaview, GB, GBC, GBA, WonderSwan/Color, PC Engine/SuperGrafx/CD. Description: "A port of MesenCE to the libretro API ... It is extremely accurate ... It even handles Super Game Boy through the libretro 'subsystem' mechanic." First added to core-info 2026-08-25 — [mesen2_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/mesen2_libretro.info)
- The libretro docs page also lists Master System and Game Gear for the Mesen2 core, and confirms GPLv3 — [docs.libretro.com mesen2](https://docs.libretro.com/library/mesen2/)
- **Mesen2 → MesenCE.** SourMesen/Mesen2 is archived (GitHub API `archived: true`, last push 2026-06-04). nesdev-org/MesenCE is GPL-3.0, has 735 stars and was pushed 2026-12-20; its latest release is 2.2.1 (2026-06-05) — [SourMesen/Mesen2](https://github.com/SourMesen/Mesen2), [nesdev-org/MesenCE](https://github.com/nesdev-org/MesenCE)
- **bsnes requirements.** "is best suited to desktop-class systems with a relatively fast CPU". Run-ahead "has high CPU requirements". PPU Fast Mode carries "a minor accuracy tradeoff" — [docs.libretro.com bsnes](https://docs.libretro.com/library/bsnes/)
- **Emulation General, SNES.** higan/ares/bsnes are "the codifier of emulation accuracy"; ares and higan are fully cycle-accurate, bsnes partially. Snes9x is "Fast enough for pretty much any toaster". Mednafen's bsnes-v059-based core is "much faster than current higan versions" but SNES "is not one" of the systems Mednafen emulates well — [Emulation General: SNES emulators](https://emulation.gametechwiki.com/index.php/Super_Nintendo_Entertainment_System_emulators)
- **Pi 5 builds.** bsnes, bsnes-jg, bsnes_mercury_accuracy, mesen2 and mesen-s all have current `linux/aarch64` builds. bsnes_hd_beta doesn't — [buildbot linux/aarch64](https://buildbot.libretro.com/nightly/linux/aarch64/latest/)

### Inferences
- **Desktop default:** mesen2, a GPLv3 core covering SNES plus six other systems at high accuracy, or bsnes. Keep bsnes_hd_beta as an optional widescreen/HD-mode7 core, desktop only.
- **Pi 5 default** (unverified): bsnes with PPU Fast Mode, or mednafen_supafaust. supafaust is a multithreaded SNES-Faust port; from memory it is designed for speed. bsnes_mercury_performance or bsnes2014_performance are the fallback.
- Benchmark all four on a Pi 5 before choosing. No source gives Pi 5 frame times.

### Gaps
- No measured Pi 5 SNES numbers (frame times or full-speed lists) for bsnes, mesen2 or supafaust. RetroPie forum pages blocked automated fetches with a browser check.
- No source on whether the mesen2 libretro core is fast enough on a Pi 5. Mesen-class accuracy usually costs CPU (inference).

## Q2. Mega Drive / Genesis / Sega CD / 32X / Master System / Game Gear

### Takeaway
- **Non-commercial, don't bundle:**
  - Genesis Plus GX: its own licence forbids sale or "commercial product or activity".
  - PicoDrive: same clause, inherited from the old MAME licence.
- **Bundleable:**
  - BlastEm: GPL-3.0+, on buildbot for all targets, core-info lists MD/SMS/GG/SG and CD image extensions.
  - clownmdemu: **AGPLv3**, MD + Sega CD, on buildbot.
  - Gearsystem: GPL-3.0+, SMS/GG/SG-1000.
  - smsplus: GPLv2.
  - jgenesis: GPLv3, Rust, covering MD/CD/32X/SMS/GG plus NES/SNES/GB/GBA/PCE. Its libretro core is a third-party wrapper (RobLoach/libretro-jgenesis) marked experimental and not on the buildbot.
- **ares** (ISC, permissive) covers MD/MS/32X/CD and more, but has no libretro core.

### Cited Findings
- **Genesis Plus GX licence.** "Redistribution and use of this code or any derivative works are permitted provided that ... Redistributions may not be sold, nor may they be used in a commercial product or activity." Copyright 1998-2003 Charles MacDonald, 2007-2026 Eke-Eke. Bundled Nuked OPN2 is LGPL-2.1+ — [Genesis-Plus-GX LICENSE.txt](https://github.com/ekeeke/Genesis-Plus-GX/blob/master/LICENSE.txt)
- **PicoDrive licence.** COPYING has the same "Redistributions may not be sold, nor may they be used in a commercial product or activity" clause; core-info licence "MAME" — [notaz/picodrive COPYING](https://github.com/notaz/picodrive/blob/master/COPYING), [picodrive_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/picodrive_libretro.info)
- **BlastEm core info.** "GPL-3.0-or-later", "v1.0.1-pre", `supported_extensions = md|gen|smd|32x|sms|gg|sg|sg1|sc|sc3|sf7|col|cue|toc|iso|chd|vgm|...`. libretro/blastem is GPL-3.0, pushed 2026-12-10 — [blastem_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/blastem_libretro.info), [libretro/blastem](https://github.com/libretro/blastem)
- **clownmdemu core info.** "AGPLv3", extensions `bin|md|gen|cue|iso|chd`, added to core-info 2025-09-10. The Clownacy/clownmdemu and clownmdemu-libretro repos are AGPL-3.0 (GitHub API) — [clownmdemu-libretro](https://github.com/Clownacy/clownmdemu-libretro), [core-info](https://github.com/libretro/libretro-core-info)
- **Gearsystem.** GPL-3.0, SMS/GG/SG-1000, pushed 2026-12-20 — [drhelius/Gearsystem](https://github.com/drhelius/Gearsystem), [gearsystem_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/gearsystem_libretro.info)
- **jgenesis.**
  - The README says: "All code in this repository is licensed under the GNU General Public License v3.0 unless explicitly stated otherwise", with an egui fork under MIT + Apache 2.0.
  - Consoles: Genesis, Sega CD, 32X, SG-1000, SMS, GG, NES, SNES (most coprocessors), GB/GBC, GBA, PC Engine/CD.
  - Linux, Windows and web are officially supported; other platforms are "not tested".
  - The renderer is GPU-based and needs Vulkan or DX12.
  - Latest release v0.15.1, 2026-11-23.

  Sources: [jsgroth/jgenesis](https://github.com/jsgroth/jgenesis)
- **libretro-jgenesis** (RobLoach) is "A libretro core for jgenesis". GPL-3.0, created 2026-10-27, 2 stars, last push 2026-12-14. The user builds it or downloads a build. It covers Sega CD Mode 1, CHD and disc control — [RobLoach/libretro-jgenesis](https://github.com/RobLoach/libretro-jgenesis)
- **jgenesis core info.** Version 0.14.1, `is_experimental = "true"`, `hw_render = "false"`, added 2026-11-02 — [jgenesis_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/jgenesis_libretro.info). Not present on any buildbot platform index 2026-12-20, and not in libretro-super recipes — [buildbot](https://buildbot.libretro.com/nightly/), [libretro-super](https://github.com/libretro/libretro-super)
- **Emulation General, Genesis** ([page](https://emulation.gametechwiki.com/index.php/Sega_Genesis_emulators)):
  - BlastEm "Aims for cycle accuracy ... has substantially higher compatibility [than Exodus]"; its sound is "a bit less accurate than Nuked core"; "System requirements are so low that there is really no reason to use anything less accurate on any reasonably modern PC. Its biggest downside is poor support for accessories or Sega 8-bit consoles".
  - PicoDrive "Strongly prioritizes performance over accuracy", is useful on a Pi Zero, and is the only Pico option. An irixxxx fork has greatly improved its accuracy.
  - ClownMDEmu: "Aims to be as accurate as possible whilst maintaining low system requirements. Also supports the Sega CD."
  - ares v131 "boasts 95% compatibility with 32X games"; with v132 "every single Sega Mega CD game at least boots", ~86% playable to completion.
- A libretro forum video comparison reports BlastEm can't run Virtua Racing (SVP) while Genesis Plus GX and PicoDrive can. This is anecdotal — [libretro forums](https://forums.libretro.com/t/this-video-shows-just-how-accurate-each-mega-drive-emulator-really-is/34109)
- **ares licence.** ISC ("Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted"). It bundles BSD-3 MAME-derived ROM-decryption code and an arcade database "generated from MAME machine data" — [ares LICENSE](https://github.com/ares-emulator/ares/blob/master/LICENSE)
- **ares systems** (dirs under `ares/`): a26 a52 cv fc gb gba md ms msx myvision n64 ng ngp pce ps1 saturn sfc sg spec ws. Latest release v148, 2026-05-30. The README says ares "trade[s] speed for code clarity" and that Windows takes a context-switch speed hit — [ares-emulator/ares](https://github.com/ares-emulator/ares)

### Inferences
- **Recommended Sega bundle:**
  - MD + Sega CD: blastem (GPLv3).
  - SMS/GG/SG: gearsystem (GPLv3).
  - 32X: either ship jgenesis's libretro core built from source in LATCH's own CI (GPLv3, experimental), or offer picodrive as a user download.
  - clownmdemu is a second MD/CD option. AGPLv3 differs from GPLv3 only in its network-interaction clause (§13), which matters only if LATCH lets remote users interact with a modified core over a network, e.g. a hosted streaming service. That applies to the native desktop app only if it modifies the core.
- **Gaps in BlastEm:** Virtua Racing (SVP) and accessories. jgenesis supports the SVP per its README.
- **jgenesis as a direct Rust dependency** isn't a library API with semver: its crates live in a workspace, unpublished. It would also make the LATCH binary GPLv3 in-process. The out-of-process libretro core keeps the boundary clean.

### Gaps
- No systematic test-ROM accuracy comparison of BlastEm vs clownmdemu vs jgenesis vs GPGX was found. Sources are anecdotal or SEO pages with inconsistent dates (tech-insider.org, ignored).
- BlastEm's 68K and Z80 historically used an x86 JIT. The buildbot has aarch64 and arm64 builds, so a portable path exists, but I didn't verify its speed on ARM.
- I didn't verify whether jgenesis's libretro core builds and runs on macOS arm64. Upstream says macOS is untested.

## Q3. Arcade: current MAME vs mame2003-plus vs FBNeo

### Takeaway
- **Current MAME:** "MAME as a whole is made available under the terms of the GNU General Public License", version 2, and its libretro core ("mame", GPLv2+) is built for all four targets. So it's the only bundleable general arcade core.
- **Not bundleable:**
  - mame2003, mame2003-plus and mame2010 remain under the MAME 0.78-era non-commercial licence.
  - FBNeo forbids monetary profit and even asking for donations.
- **Neo Geo specifically:** Geolith (BSD-3-Clause + MIT) is permissive and on the buildbot.

### Cited Findings
- **MAME COPYING.** "MAME as a whole is made available under the terms of the GNU General Public License. Individual source files may be made available under less restrictive licenses"; "under the terms of the GNU General Public License version 2"; the hash directory is CC0 — [mamedev/mame COPYING](https://github.com/mamedev/mame/blob/master/COPYING)
- mame core info: "GPLv2+" — [mame_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/mame_libretro.info). Builds on macOS arm64, Windows x64, Linux x64 and aarch64, all 2026-12-20 — [buildbot](https://buildbot.libretro.com/nightly/)
- **mame2003-plus.** "MAME 2003-Plus is licensed under the classic MAME Non-Commercial license and specifically the license of MAME 0.78"; "MAME is free. Its source code is free. Selling either is not allowed." — [mame2003-plus LICENSE.md](https://github.com/libretro/mame2003-plus-libretro/blob/master/LICENSE.md)
- **FBNeo licence.** "You may not sell, lease, rent or otherwise seek to gain monetary profit from FB Neo"; "You may not ask for donations to support your work on any project that uses the FB Neo source code"; and "Due to the use of MAME code in FB Neo, FB Neo is also subject to the terms of the MAME license." — [FBNeo src/license.txt](https://github.com/finalburnneo/FBNeo/blob/master/src/license.txt)
- fbneo and fbalpha2012 are "Non-commercial" in core-info — [core-info](https://github.com/libretro/libretro-core-info)
- **Neo Geo.** geolith: "BSD-3-Clause, MIT", Neo Geo (`neo|cue|chd`), built on all four targets. neocd (Neo Geo CD): "LGPLv3" — [core-info](https://github.com/libretro/libretro-core-info), [buildbot](https://buildbot.libretro.com/nightly/)

### Inferences
- **FBNeo's donation clause** is the strictest of the set. A donation-funded LATCH, e.g. a GitHub Sponsors button, could already conflict if FBNeo were bundled, not just a paid tier.
- **Current MAME instead of mame2003:**
  - ROM sets must match current MAME, not 0.78. That's a UX change for users with mame2003 sets.
  - The core is large (hundreds of MB, from memory) and heavy on a Pi. Consider it an optional download of a GPL core rather than a default.
  - Pair it with geolith for Neo Geo.

### Gaps
- No size or Pi 5 performance figures for the current MAME libretro core were retrieved.
- I didn't check whether a reduced-driver MAME libretro build (subtarget, e.g. arcade-only) is published on the buildbot.

## Q4. 3DO and the remaining systems

### Takeaway
3DO has no bundleable core: opera inherits FreeDO's "modified GNU LGPL" with commercial use "strictly forbidden without owners approval". The rest of EmulatorJS's systems already default to GPL/zlib cores (see Q0), all built on the four targets except azahar on Linux aarch64.

### Cited Findings
- **opera LICENSE.** "The FreeDO licensed under modified GNU LGPL"; "Any commercial uses of FreeDO sources or any knowledge obtained by studying or reverse engineering of the sources ... is strictly forbidden without owners approval"; "The above notes are taking precedence over GNU LGPL in conflicting situations." — [opera-libretro LICENSE](https://github.com/libretro/opera-libretro/blob/master/LICENSE). Core-info lists "LGPL/Non-commercial" — [opera_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/opera_libretro.info)
- ares' system list has no 3DO entry — [ares](https://github.com/ares-emulator/ares)
- **Licences from core-info** ([core-info](https://github.com/libretro/libretro-core-info)):
  - ppsspp: GPLv2
  - melonds: GPL-3.0+; melondsds: GPLv3+ (1.4.0); desmume: GPLv2
  - pcsx_rearmed: GPLv2; swanstation: GPLv3; mednafen_psx_hw: GPLv2
  - mupen64plus_next: GPLv2; parallel_n64: GPLv2
  - azahar: GPL-3.0+
  - yabause: GPL-2.0+; mednafen_saturn: GPL-2.0+
  - virtualjaguar: GPLv3
  - stella: GPL-2.0+; prosystem: GPL-2.0+; a5200: GPL-2.0+
  - handy: zlib
  - mednafen_vb / ngp / wswan / pce / pcfx: GPL-2.0+
  - gearcoleco: GPLv3
  - vice: GPLv2; puae: GPL-2.0-only; dosbox_pure: GPLv2
  - same_cdi: GPLv3
- **Per-platform gaps on the buildbot, 2026-12-20:**
  - azahar: no linux/aarch64 build
  - desmume2015 and kronos: no macOS arm64 build
  - parallel_n64: macOS arm64 build dated 2026-12-03, older than the rest

  Source: [buildbot](https://buildbot.libretro.com/nightly/)
- **HW-render cores.** mupen64plus_next, ppsspp, flycast, azahar and mednafen_psx_hw use HW render. This is from the earlier note and memory; I didn't re-verify per `.info` `hw_render` fields here.

### Inferences
- **Lower-risk defaults for a first native release:**
  - swanstation (GPLv3) or pcsx_rearmed for PSX
  - melondsds for NDS
  - stella (current) instead of stella2014. Current Stella is more accurate; it is the newer upstream (inference).
- **N64, PSP, 3DS and Saturn need the HW-render bridge** (GL/Vulkan) from the earlier note's A1, or a software renderer (Beetle Saturn is software). Defer them.

### Gaps
- I didn't fetch the per-core `hw_render` flags for N64, PSP, 3DS or PSX-HW in this pass.
- I found no FOSS 3DO core other than opera/4do (same codebase; core-info has both pointing at FreeDO lineage) — [libretro/4do-libretro](https://github.com/libretro/4do-libretro)

## Q5. Pure-Rust emulators: accuracy results, libretro cores, library APIs

### Takeaway
The Rust situation has changed since the earlier note:
- **Libretro cores now exist** for several Rust emulators:
  - RustyNES (GPLv3+, on buildbot for all four targets; 142/144 AccuracyCoin on the wiki's libretro table)
  - TetaNES (MIT OR Apache-2.0; tetanes-libretro crate in-repo, not on buildbot; AccuracyCoin 105/139 to 112/141)
  - jgenesis (GPLv3; experimental third-party libretro; NES AccuracyCoin 120–124)
  - RustBoyAdvance-NG (MIT; libretro crate in-repo, very active)
  - Boytacean (Apache-2.0; on buildbot)
  - Holani (Lynx, GPLv3; on buildbot)
- **gamegirl** publishes partial test-suite results but is GPL-3.0 and quieter.
- **Accuracy:** none of them yet beats the C/C++ references except RustyNES on the NES, per one community table.

### Cited Findings
- **AccuracyCoin results** from the Emulation General wiki ([NES emulators page](https://emulation.gametechwiki.com/index.php/Nintendo_Entertainment_System_emulators), wikitext fetched 2026-12-20):
  - Standalone: Nestopia UE 145/147 (2026/11/05); BeesNES (MIT) 145/147; MesenCE 143/147 (2026/10/25); NintendulatorNRS 133/147; jgenesis 124/147 (2026/10/25) and 120/139 (2026/05/05); ares 123/147; TetaNES 105/139 (2026/05/05) and 112/141 web build (2026/08/23); puNES 102/147; FCEUX 84/147.
  - Libretro cores table: Nestopia 144/144, RustyNES 142/144, Mesen (v0.9.9 core) 108/144, fixNES 98/144, QuickNES 85/144, FCEUmm "84/144, 3 skipped" (all 2026/09/09).
  - The same page says ares' NES core is "just about on par with Mesen in terms of accuracy".
  - The wiki lists RustyNES as MIT and jgenesis as MIT (SNES page). Both are wrong per their repos: GPLv3+ and GPLv3. So the wiki's licence column is unreliable.
- **RustyNES core info:**
  - `license = "GPLv3+"`, version v3.4.0, author DoubleGate.
  - Described as "a cycle-accurate Nintendo Entertainment System emulator written in pure Rust, with an unsafe-free #![no_std] emulation core. Targeting the higan and Mesen2 accuracy tier ... 208 mapper families ... full Famicom Disk System ... Vs. System".
  - Added 2026-08-25.

  Sources: [rustynes_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/rustynes_libretro.info). The repo doublegate/RustyNES is GPL-3.0, 12 stars, pushed 2026-12-19, and is built via libretro-super recipes from `crates/rustynes-libretro` — [doublegate/RustyNES](https://github.com/doublegate/RustyNES), [libretro-super recipes](https://github.com/libretro/libretro-super). On buildbot macOS arm64, Windows x64, Linux x64 and aarch64 — [buildbot](https://buildbot.libretro.com/nightly/)
- **TetaNES:**
  - Workspace licence "MIT OR Apache-2.0"; LICENSE-MIT and LICENSE-APACHE in the repo.
  - Crates: tetanes, tetanes-core, tetanes-utils, and **tetanes-libretro** (cdylib "A libretro core for TetaNES", `publish = false`, `tetanes_libretro.info` in-tree).
  - Over 30 mappers covering ~98.2% of NesCartDB licensed games (~2402/2447).
  - `tetanes-core` "follows semantic versioning". Save states from 0.16+ load in any 1.x.

  Sources: [lukexor/tetanes](https://github.com/lukexor/tetanes) (Cargo.toml, tetanes-libretro/Cargo.toml, README). tetanes 1.0.0 was published on crates.io 2026-11-24 — [crates.io tetanes](https://crates.io/crates/tetanes). No tetanes core appears in core-info or on the buildbot — [core-info](https://github.com/libretro/libretro-core-info), [buildbot](https://buildbot.libretro.com/nightly/)
- **RustBoyAdvance-NG.** MIT, 677 stars. `platform/` has rustboyadvance-libretro, -sdl2, -wasm, -jni, -minifb, -term. Very active: commits on 2026-12-20 (GPU window fixes, PSG channels). It tests against jsmolka/gba-tests — [michelhe/rustboyadvance-ng](https://github.com/michelhe/rustboyadvance-ng). This corrects the earlier note's "last pushed August 2024". Not on the buildbot — [buildbot](https://buildbot.libretro.com/nightly/)
- **gamegirl.** GPL-3.0, last push 2025-05-11.
  - GB: "All Blargg tests (oam_bug untested)"; Mooneye acceptance 41/70; emulator-only 27/28; dmg-acid2 and cgb-acid2 pass.
  - GBA (mgba suite): Memory 1552/1552, Timing 1395/2020, DMA 1248/1256, Timer count-up "Freezes".
  - The NDS core is "unable to boot anything".

  Source: [anellie/gamegirl](https://github.com/anellie/gamegirl)
- **Boytacean.** libretro core, Apache-2.0, GB/GBC/GBA, on buildbot for all four targets; crate 0.16.1, 2026-12-11 — [boytacean_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/boytacean_libretro.info), [crates.io](https://crates.io/crates/boytacean)
- **Holani.** "Atari - Lynx (Holani)", GPLv3, by LLeny: "get closer to the Lynx hardware and provide a better emulation experience than the current Handy ports" — [holani_libretro.info](https://github.com/libretro/libretro-core-info/blob/master/holani_libretro.info)
- **Other Rust GB crates:** rboy (MIT), gameroy (Apache-2.0), vibe-emu-core 0.1.0 (2026-12-19, "Cycle-accurate Game Boy / Game Boy Color emulation library") — [mvdnes/rboy](https://github.com/mvdnes/rboy), [Rodrigodd/gameroy](https://github.com/Rodrigodd/gameroy), [crates.io search](https://crates.io/search?q=libretro)

### Inferences
- **NES:**
  - RustyNES is now a credible bundleable NES core, if the wiki's 142/144 holds. Caveats: it is GPLv3 and very young (12 stars).
  - TetaNES is the only permissive (MIT/Apache) NES core with a semver library API. LATCH could link `tetanes-core` in-process, with no IPC and no GPL, and feed frames straight into wgpu. It is less accurate (≈105–112 on AccuracyCoin vs 143–145 for the leaders).
- **GB/GBA:** for a permissive in-process option, RustBoyAdvance-NG (MIT) and Boytacean (Apache-2.0) exist. mgba (MPL-2.0) stays the accuracy pick via libretro.
- **SNES/Genesis in Rust:** jgenesis is the only serious one, and it is GPLv3. Use it through libretro, out of process.
- **"Good enough" verdict:**
  - Pure Rust is good enough for NES (RustyNES in accuracy, TetaNES as a permissive library).
  - Plausibly for GB.
  - Not yet proven for GBA, SNES or Genesis: there are no published suite-level results comparable to mGBA, bsnes or BlastEm.

### Gaps
- I found no independent mGBA-suite or gba-tests scores for RBA-NG or Boytacean.
- I found no SNES test-ROM results for jgenesis.
- I didn't verify RustyNES's 142/144 against the AccuracyCoin project itself.

## Q6. Rust libretro frontend libraries, and ares as an embeddable library

### Takeaway
- **retro-rs** is still the only general Rust libretro *frontend* library on crates.io.
  - Apache-2.0, 0.7.1 (2026-12-12), ~2.5 kLOC.
  - It has grown a GL HW-render path (surfman, glReadPixels readback).
  - It is limited to one emulator per thread, has no core-options v1/v2 support (only GET_VARIABLE), no audio resampling, and no Vulkan.
- **Newer bits worth reusing:**
  - `gisst-rust-libretro-sys` (MIT bindgen bindings, 2026-11-07), which retro-rs now uses.
  - `romi` (MIT, a terminal frontend on libloading + cpal + gilrs + rtrb) as reference code.
  - `librashader` (MPL-2.0 OR GPL-3.0, RetroArch shader runtime with a wgpu backend, from memory) for CRT shaders.
- **ares** has no libretro core and no stable embedding API.
- **Verdict:** writing LATCH's own frontend on `gisst-rust-libretro-sys` + libloading remains the better plan, borrowing from retro-rs.

### Cited Findings
- **retro-rs** ([JoeOsborn/retro-rs](https://github.com/JoeOsborn/retro-rs), [crates.io](https://crates.io/crates/retro-rs)):
  - crates.io: version 0.7.1, created 2019-10-30, updated 2026-12-12, 18,022 downloads, licence Apache-2.0, 9 stars.
  - Dependencies: `gisst-rust-libretro-sys ^0.4`, `libloading >=0.8.9`, `printf-compat`, `renderdoc`, `bmp`; optional `gl`, `surfman`, `euclid`.
  - The README calls it "A little libretro frontend library for automated control" and advises against "loading multiple cores or one core multiple times in a single OS process".
- **retro-rs source** (2026-12-20 clone; `src/emulator.rs`, `src/gl_gfx.rs`):
  - Handles SET_PIXEL_FORMAT, GET_CAN_DUPE, SET_MEMORY_MAPS, SET_HW_RENDER / GET_PREFERRED_HW_RENDER, GET_VARIABLE, GET_LOG_INTERFACE, GET_PERF_INTERFACE, SET_CONTROLLER_INFO, SET_KEYBOARD_CALLBACK.
  - Its preferred HW API is `RETRO_HW_CONTEXT_OPENGL`; it reads frames back with `gl::ReadPixels` and rejects Vulkan/D3D contexts.
  - It panics with "Can't use multiple emulators in one thread currently".
  - Serialize/unserialize are exposed.
- **gisst-rust-libretro-sys** 0.4.2: "libretro API bindings generated via bindgen", MIT, created 2026-11-07, repo joeosborn/rust-libretro — [crates.io](https://crates.io/crates/gisst-rust-libretro-sys)
- **Older crates:**
  - rust-libretro / rust-libretro-sys 0.3.2: last release 2023-02-27, MIT; for writing cores. The upstream max-m/rust-libretro was last pushed 2023-02-27.
  - libretro-rs 0.1.3 (2021) and libretro-sys 0.1.1 (2018): stale.
  - libretro-core 1.1.0 (2026-11-28): "core-export abstraction", i.e. for cores.

  Sources: [crates.io libretro search](https://crates.io/search?q=libretro), [max-m/rust-libretro](https://github.com/max-m/rust-libretro)
- **romi** 0.6.4 (2026-11-05): "Play your games in your terminal: a libretro frontend and game library, with RetroAchievements". MIT; deps libloading, cpal, gilrs, rtrb, ratatui — [crates.io romi](https://crates.io/crates/romi), [TitaniteScale/romi](https://github.com/TitaniteScale/romi)
- **Other small frontends:** asobou 0.2.3 (terminal frontend, MIT) and play96 (libretro harness for *96 fantasy cores, MIT) — [crates.io](https://crates.io/search?q=libretro)
- **librashader** 0.12.1 (2026-10-11): "RetroArch shaders for all.", MPL-2.0 OR GPL-3.0-only, 141k downloads — [SnowflakePowered/librashader](https://github.com/SnowflakePowered/librashader)
- **ares** has no `libretro` directory at the repo root (ares, desktop-ui, hiro, libco, mia, nall, ruby, ...). A GitHub repo search for "ares libretro" returned nothing. There is no ares `.info` in core-info — [ares-emulator/ares](https://github.com/ares-emulator/ares), [core-info](https://github.com/libretro/libretro-core-info)
- ares also self-describes as trading "speed for code clarity" — [ares README](https://github.com/ares-emulator/ares)

### Inferences
- **retro-rs** is now closer to usable, but its threading model (one emulator per thread, globals in thread_local) fits LATCH's planned one-helper-process-per-core design rather than in-process use. It lacks core options v2, audio and Vulkan. Adopting it would mean forking it.
- **Recommendation:** depend on `gisst-rust-libretro-sys` (MIT) for bindings and write `latch-retro-host` (about 2–3 kLOC, judging by retro-rs's size), copying patterns from retro-rs (HW-GL readback) and romi (cpal + rtrb audio, gilrs input).
- **librashader** gives CRT/slang shaders on wgpu without writing them. Its MPL-2.0 option is compatible with an MIT host (file-level copyleft only). Verify the wgpu backend's maturity.
- **ares as an embeddable multi-system library:**
  - ISC is the most permissive multi-system licence available, covering a26/a52/cv/fc/gb/gba/md/ms/msx/n64/ng/ngp/pce/ps1/saturn/sfc/sg/ws.
  - It would need a custom C ABI shim over its nall/C++ codebase, and ares favours accuracy over speed (bad for the Pi).
  - Worth it only if a fully permissive, in-process route becomes a hard requirement. Otherwise libretro + GPL cores out of process is far less work.
  - Candidate for a later spike: wrap ares in a libretro-style shim. An ISC licence allows linking in-process.

### Gaps
- I didn't confirm librashader's wgpu runtime status for 0.12 (from memory it has a wgpu backend).
- No Rust crate bridging libretro Vulkan HW render to wgpu was found (unchanged from the earlier note).
- I didn't check whether any community fork exposes ares as a libretro core outside GitHub (e.g. GitLab, Codeberg).
