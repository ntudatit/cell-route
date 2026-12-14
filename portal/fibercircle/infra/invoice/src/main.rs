use fiber_types::CkbInvoice;
use std::io::{self, Read};

fn main() {
    // FromStr checks the signed invoice and its bounded compressed payload.
    let mut input = String::new();
    let invoice = io::stdin()
        .take(8193)
        .read_to_string(&mut input)
        .ok()
        .filter(|&len| len <= 8192)
        .and_then(|_| input.parse::<CkbInvoice>().ok());
    if let Some(value) = invoice {
        serde_json::to_writer(io::stdout(), &value).expect("invoice JSON");
    } else {
        std::process::exit(2);
    }
}
