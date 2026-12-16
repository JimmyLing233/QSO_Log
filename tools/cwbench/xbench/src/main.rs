// 同题对比：用 CW4I 的仿真器生成带标准答案的 WAV（gen），或用 CW4I 解码任意 WAV（dec）。
// 本地评测用，不进项目。
use cw4i::sim::{Channel, Fist, Scene, Station, Tone};
use cw4i::Config;
use std::fmt::Write as _;
use std::path::Path;

const QSO: [&str; 8] = [
    "CQ CQ DE BG1UX BG1UX K",
    "BG1UX DE JA1XYZ UR 599 599 NAME TARO QTH TOKYO BK",
    "R TNX FER CALL UR RST 579 HR NAME LI QTH BEIJING HW",
    "QRZ DE BH4ABC K",
    "VK2DEF DE BG7IJK GM OM TNX RPRT 559 WX SUNNY TEMP 25C",
    "CQ TEST BY1PK BY1PK TEST",
    "TU 73 ES GL DE BA4QRS SK",
    "DL1MN DE BD8XYZ RIG IC7300 ANT DIPOLE PWR 100W",
];

fn text(k: u64) -> String {
    QSO[(k as usize) % QSO.len()].to_string()
}

fn write_wav(path: &Path, x: &[f64], rate: u32) {
    let spec = hound::WavSpec { channels: 1, sample_rate: rate, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
    let peak = x.iter().fold(0.0f64, |m, v| m.max(v.abs())).max(1e-9);
    let mut w = hound::WavWriter::create(path, spec).unwrap();
    for &v in x {
        w.write_sample((v / peak * 30000.0) as i16).unwrap();
    }
    w.finalize().unwrap();
}

fn read_wav(path: &Path) -> (u32, Vec<f64>) {
    let mut r = hound::WavReader::open(path).unwrap();
    let spec = r.spec();
    let ch = spec.channels as usize;
    let x: Vec<f64> = match spec.sample_format {
        hound::SampleFormat::Float => r.samples::<f32>().map(|s| s.unwrap() as f64).collect(),
        hound::SampleFormat::Int => {
            let full = (1i64 << (spec.bits_per_sample - 1)) as f64;
            r.samples::<i32>().map(|s| s.unwrap() as f64 / full).collect()
        }
    };
    (spec.sample_rate, x.chunks(ch).map(|c| c[0]).collect())
}

struct Out {
    dir: String,
    man: String,
    k: usize,
}

impl Out {
    // 只记第一台（目标台）为标准答案；其他台是干扰
    fn put(&mut self, group: &str, cond: &str, sc: &Scene) {
        let name = format!("{:04}_{group}_{cond}.wav", self.k);
        self.k += 1;
        write_wav(&Path::new(&self.dir).join(&name), &sc.render(), sc.rate);
        let secs = sc.secs();
        match sc.stations.first() {
            Some(st) => {
                let _ = writeln!(self.man, "{name}\t{group}\t{cond}\t{:.1}\t{:.1}\t{secs:.1}\t{}", st.freq, st.wpm, st.text);
            }
            None => {
                let _ = writeln!(self.man, "{name}\t{group}\t{cond}\t0\t0\t{secs:.1}\t");
            }
        }
    }
}

fn st(t: &str, wpm: f64, seed: u64) -> Station {
    let mut s = Station::new(t, 700.0, wpm);
    s.seed = seed;
    s.start = 1.0;
    s
}

fn gen(dir: &str, seeds: u64, start: u64) {
    std::fs::create_dir_all(dir).unwrap();
    let mut o = Out { dir: dir.to_string(), man: String::from("file\tgroup\tcond\tfreq\twpm\tsecs\ttext\n"), k: 0 };
    let mut k = 0u64;
    let mut next = || {
        k += 1;
        k
    };
    for seed in start..start + seeds {
        // 1. 单台，信噪比 × 速度（key-down，2500 Hz 带宽）
        for snr in [20.0, 10.0, 5.0, 0.0, -3.0, -6.0] {
            for wpm in [15.0, 25.0, 35.0] {
                let n = next();
                let mut s = st(&text(n), wpm, 100 * seed + n);
                s.jitter = 0.03;
                o.put("snr", &format!("{snr}dB_{wpm}wpm"), &Scene::new(8000, vec![s], snr, seed * 7 + n));
            }
        }
        // 2. 发报手法，20 WPM，10 dB
        for (fname, fist, jit) in [("even", Fist::Even, 0.05), ("paddle", Fist::Paddle, 0.05), ("bug", Fist::Bug, 0.08), ("straight", Fist::Straight, 0.12), ("straight-bad", Fist::Straight, 0.2)] {
            let n = next();
            let mut s = st(&text(n), 20.0, 100 * seed + n);
            s.fist = fist;
            s.jitter = jit;
            o.put("fist", fname, &Scene::new(8000, vec![s], 10.0, seed * 7 + n));
        }
        // 3. 衰落（ITU-R F.1487），25 WPM，10 dB
        for (cname, ch) in Channel::presets() {
            let n = next();
            let mut s = st(&text(n), 25.0, 100 * seed + n);
            s.channel = ch;
            s.jitter = 0.03;
            o.put("fade", cname, &Scene::new(8000, vec![s], 10.0, seed * 7 + n));
        }
        // 4. 邻台：同功率 / 强 10 dB，偏 40–200 Hz（目标在 700 Hz）
        for rel in [0.0, 10.0] {
            for off in [40.0, 60.0, 80.0, 100.0, 150.0, 200.0] {
                let n = next();
                let mut s = st(&text(n), 22.0, 100 * seed + n);
                s.jitter = 0.03;
                let mut nb = Station::new("TEST DE JA1ZLO JA1ZLO TEST TEST DE JA1ZLO K", 700.0 + off, 27.0);
                nb.amp = s.amp * 10f64.powf(rel / 20.0);
                nb.start = 0.3;
                nb.seed = 999 + n;
                o.put("nbr", &format!("{rel}dB_{off}Hz"), &Scene::new(8000, vec![s, nb], 10.0, seed * 7 + n));
            }
        }
        // 5. 各种损伤，22 WPM，10 dB
        for imp in ["impulses", "crashes", "buzz", "agc", "carrier", "ppm", "wander", "chirp", "drift", "clicks", "speeddrift"] {
            let n = next();
            let mut s = st(&text(n), 22.0, 100 * seed + n);
            s.jitter = 0.03;
            match imp {
                "chirp" => s.chirp = 30.0,
                "drift" => s.drift = 3.0,
                "clicks" => s.rise = 0.0,
                "speeddrift" => s.wpm_end = 28.0,
                _ => {}
            }
            let mut sc = Scene::new(8000, vec![s], 10.0, seed * 7 + n);
            match imp {
                "impulses" => {
                    sc.impulse_hz = 10.0;
                    sc.impulse_amp = 1.0;
                }
                "crashes" => {
                    sc.crash_hz = 1.0;
                    sc.crash_amp = 1.0;
                }
                "buzz" => {
                    sc.buzz_hz = 100.0;
                    sc.buzz_amp = 0.05;
                }
                "agc" => {
                    sc.agc = 0.3;
                    sc.crash_hz = 0.3;
                    sc.crash_amp = 0.6;
                }
                "carrier" => sc.qrm.push(Tone { freq: 850.0, amp: 0.3 }),
                "ppm" => sc.rate_ppm = 2000.0,
                "wander" => {
                    sc.noise_wander = 10.0;
                    sc.noise_step = 6.0;
                }
                _ => {}
            }
            o.put("imp", imp, &sc);
        }
        // 6. 实测条件（CW4I 的 realistic 场景），单台 / 带邻台
        for nb in [false, true] {
            let n = next();
            let sc = Scene::realistic(&text(n), nb, 100 * seed + n);
            o.put("real", if nb { "neighbour" } else { "alone" }, &sc);
        }
        // 7. 空台：60 秒，没有 CW
        for bg in ["white", "crashes", "impulses", "buzz", "carrier", "agc-crashes", "wander"] {
            let n = next();
            let mut sc = Scene::silence(60.0, seed * 7 + n);
            match bg {
                "crashes" => {
                    sc.crash_hz = 1.0;
                    sc.crash_amp = 1.0;
                }
                "impulses" => {
                    sc.impulse_hz = 10.0;
                    sc.impulse_amp = 1.0;
                }
                "buzz" => {
                    sc.buzz_hz = 100.0;
                    sc.buzz_amp = 0.05;
                }
                "carrier" => sc.qrm.push(Tone { freq: 700.0, amp: 0.3 }),
                "agc-crashes" => {
                    sc.agc = 0.3;
                    sc.crash_hz = 0.3;
                    sc.crash_amp = 0.6;
                }
                "wander" => {
                    sc.noise_wander = 10.0;
                    sc.noise_step = 6.0;
                }
                _ => {}
            }
            o.put("silence", bg, &sc);
        }
    }
    std::fs::write(Path::new(dir).join("manifest.tsv"), &o.man).unwrap();
    println!("wrote {} files to {dir}", o.k);
}

// 解码一个目录下的所有 WAV，每个文件一行：文件名 \t 用时比 \t [频率:文字]|…
fn dec(dir: &str, out: &str) {
    let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".wav")).collect();
    names.sort();
    let mut s = String::new();
    for name in names {
        let (rate, x) = read_wav(&Path::new(dir).join(&name));
        let t = std::time::Instant::now();
        let ev = cw4i::sim::decode(&x, rate, Config::default());
        let rt = t.elapsed().as_secs_f64() / (x.len() as f64 / rate as f64);
        let tr = cw4i::sim::texts(&ev);
        let parts: Vec<String> = tr.iter().map(|t| format!("{:.1}:{}", t.1, t.2.replace('|', " "))).collect();
        let _ = writeln!(s, "{name}\t{rt:.4}\t{}", parts.join("|"));
    }
    std::fs::write(out, s).unwrap();
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    match a.get(1).map(|s| s.as_str()) {
        Some("gen") => gen(&a[2], a.get(3).and_then(|s| s.parse().ok()).unwrap_or(3), a.get(4).and_then(|s| s.parse().ok()).unwrap_or(1)),
        Some("dec") => dec(&a[2], &a[3]),
        _ => eprintln!("xbench gen DIR [seeds] | dec DIR OUT"),
    }
}
