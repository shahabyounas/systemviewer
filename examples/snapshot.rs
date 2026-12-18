use system_viewer::Sampler;
fn main() {
    let mut sampler = Sampler::default();
    sampler.sample().unwrap();
    std::thread::sleep(std::time::Duration::from_secs(1));
    println!(
        "{}",
        serde_json::to_string(&sampler.sample().unwrap()).unwrap()
    );
}
