use serde::{Deserialize, Serialize};
use std::io::{self, Read};

#[derive(Deserialize)]
struct Input {
    raw: String,
    locale: Option<String>,
}

#[derive(Serialize)]
struct Output {
    raw: String,
    locale: Option<String>,
    status: &'static str,
    value: Option<f64>,
    reason: Option<&'static str>,
}

fn separators(locale: &str) -> Option<(char, char)> {
    let tag = locale.replace('_', "-").to_ascii_lowercase();
    let language = tag.split('-').next()?;
    match language {
        "en" => Some(('.', ',')),
        "sr" | "de" | "fr" | "es" | "it" | "pt" | "ru" | "uk" | "nl" | "pl" | "cs" | "sk" | "hr" | "bs" | "sl" | "hu" | "tr" => Some((',', '.')),
        _ => None,
    }
}

fn parse(input: Input) -> Output {
    let Some(locale) = input.locale.as_deref() else {
        return Output { raw: input.raw, locale: None, status: "ambiguous", value: None, reason: Some("LOCALE_REQUIRED") };
    };
    if locale.is_empty() {
        return Output { raw: input.raw, locale: None, status: "ambiguous", value: None, reason: Some("LOCALE_REQUIRED") };
    }
    let Some((decimal, group)) = separators(locale) else {
        return Output { raw: input.raw, locale: Some(locale.to_string()), status: "ambiguous", value: None, reason: Some("UNSUPPORTED_LOCALE") };
    };

    let raw = input.raw.trim();
    if raw.is_empty() || raw.starts_with('+') || raw.starts_with('-') {
        return Output { raw: input.raw, locale: Some(locale.to_string()), status: "invalid", value: None, reason: Some("INVALID_NUMBER") };
    }

    let normalized_space = raw.replace('\u{00a0}', " ").replace('\u{202f}', " ");
    let (integer_part, fraction_part) = match normalized_space.split_once(decimal) {
        Some((left, right)) if !right.is_empty() && !right.contains(decimal) => (left, Some(right)),
        Some(_) => return Output { raw: input.raw, locale: Some(locale.to_string()), status: "invalid", value: None, reason: Some("INVALID_DECIMAL") },
        None => (normalized_space.as_str(), None),
    };

    let integer_clean = if integer_part.contains(group) || integer_part.contains(' ') {
        let group_char = if integer_part.contains(group) { group } else { ' ' };
        let chunks: Vec<&str> = integer_part.split(group_char).collect();
        if chunks.len() < 2 || chunks[0].is_empty() || chunks[0].len() > 3 || chunks.iter().skip(1).any(|c| c.len() != 3 || !c.chars().all(|x| x.is_ascii_digit())) || !chunks[0].chars().all(|x| x.is_ascii_digit()) {
            return Output { raw: input.raw, locale: Some(locale.to_string()), status: "invalid", value: None, reason: Some("INVALID_GROUPING") };
        }
        chunks.concat()
    } else {
        integer_part.to_string()
    };

    if fraction_part.map(|f| !f.chars().all(|c| c.is_ascii_digit())).unwrap_or(false) {
        return Output { raw: input.raw, locale: Some(locale.to_string()), status: "invalid", value: None, reason: Some("INVALID_DECIMAL") };
    }
    if integer_clean.is_empty() || !integer_clean.chars().all(|c| c.is_ascii_digit()) {
        return Output { raw: input.raw, locale: Some(locale.to_string()), status: "invalid", value: None, reason: Some("INVALID_NUMBER") };
    }

    let canonical = match fraction_part {
        Some(f) => format!("{}.{}", integer_clean, f),
        None => integer_clean,
    };
    match canonical.parse::<f64>() {
        Ok(value) if value.is_finite() => Output { raw: input.raw, locale: Some(locale.to_string()), status: "parsed", value: Some(value), reason: None },
        _ => Output { raw: input.raw, locale: Some(locale.to_string()), status: "invalid", value: None, reason: Some("NUMBER_OUT_OF_RANGE") },
    }
}

fn main() {
    let mut input = String::new();
    if io::stdin().read_to_string(&mut input).is_err() { std::process::exit(2); }
    let values: Vec<Input> = match serde_json::from_str(&input) {
        Ok(values) => values,
        Err(_) => { eprintln!("expected JSON array of {{raw, locale}}"); std::process::exit(2); }
    };
    let output: Vec<Output> = values.into_iter().map(parse).collect();
    println!("{}", serde_json::to_string(&output).expect("serialize output"));
}

#[cfg(test)]
mod tests {
    use super::*;
    fn p(raw: &str, locale: Option<&str>) -> Output {
        parse(Input { raw: raw.into(), locale: locale.map(str::to_string) })
    }
    #[test] fn en_grouping_and_decimal() { assert_eq!(p("1,750", Some("en-US")).value, Some(1750.0)); assert_eq!(p("1.75", Some("en-US")).value, Some(1.75)); }
    #[test] fn sr_and_de_decimal_and_grouping() { assert_eq!(p("1,750", Some("sr-Latn")).value, Some(1.75)); assert_eq!(p("1.750", Some("de-DE")).value, Some(1750.0)); }
    #[test] fn missing_locale_is_ambiguous() { assert_eq!(p("1,750", None).status, "ambiguous"); }
    #[test] fn empty_locale_is_treated_as_missing() { assert_eq!(p("1,750", Some("")).reason, Some("LOCALE_REQUIRED")); }
    #[test] fn malformed_fraction_has_decimal_reason() { assert_eq!(p("1.2x", Some("en-US")).reason, Some("INVALID_DECIMAL")); }
    #[test] fn malformed_grouping_is_rejected() { assert_eq!(p("12,50", Some("en-US")).status, "invalid"); }
    #[test] fn unsupported_locale_is_not_guessed() { assert_eq!(p("1,5", Some("xx-ZZ")).status, "ambiguous"); }
    #[test] fn space_grouping_is_supported() { assert_eq!(p("12 500,75", Some("fr-FR")).value, Some(12500.75)); }
}