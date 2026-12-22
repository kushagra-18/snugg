//! Search that forgives typing mistakes.
//!
//! Every word must match somewhere. Exact matches always come first, and close
//! ones only follow. Nothing here ever sees a concealed value, because those
//! are never put in the searchable text.

use serde::Serialize;
use unicode_normalization::UnicodeNormalization;

/// Why an item is in the results.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Found {
    /// Only matches if you allow for a typing mistake.
    pub close: bool,
    /// What to highlight in the name: start and end, in UTF-16 units.
    pub hits: Vec<(u32, u32)>,
    /// The text around a match that isn't in the name.
    pub snippet: Option<String>,
    #[serde(skip)]
    pub(crate) rank: u8,
    #[serde(skip)]
    pub(crate) edits: u8,
}

// How good a match is, best last.
const CLOSE_ELSEWHERE: u8 = 1;
const CLOSE_NAME: u8 = 2;
const ELSEWHERE: u8 = 3;
const IN_NAME: u8 = 4;
const STARTS_WORD: u8 = 5;

/// What can be searched about one item.
pub struct Subject<'a> {
    pub name: &'a str,
    pub tags: &'a [String],
    pub collections: &'a [String],
    /// Notes, bodies and visible fields.
    pub text: &'a str,
    /// The file type. Never matched loosely.
    pub kind: &'a str,
}

/// Lowercase, without accents. Only Latin-style marks go: vowel signs in
/// scripts like Devanagari are part of the word.
fn fold_char(c: char) -> impl Iterator<Item = char> {
    c.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).flat_map(char::to_lowercase)
}
fn fold(text: &str) -> String {
    text.chars().flat_map(fold_char).collect()
}

/// A run of letters and digits, and where it sits in the original.
struct Token {
    letters: Vec<char>,
    start: u32,
    end: u32,
}

fn tokens(text: &str) -> Vec<Token> {
    let mut out: Vec<Token> = Vec::new();
    let (mut at, mut inside) = (0, false);
    for c in text.chars() {
        let end = at + c.len_utf16() as u32;
        let mark = ('\u{300}'..='\u{36f}').contains(&c);
        if c.is_alphanumeric() || (mark && inside) {
            if !inside {
                out.push(Token { letters: Vec::new(), start: at, end });
            }
            inside = true;
            if let Some(token) = out.last_mut() {
                token.letters.extend(fold_char(c));
                token.end = end;
            }
        } else {
            inside = false;
        }
        at = end;
    }
    out
}

/// Folded text that remembers which original character each byte came from.
struct Mapped {
    text: String,
    /// For each byte: the original character's start and end.
    from: Vec<(u32, u32)>,
}

impl Mapped {
    fn new(text: &str) -> Self {
        let mut out = Self { text: String::new(), from: Vec::new() };
        let mut at = 0;
        for c in text.chars() {
            let end = at + c.len_utf16() as u32;
            let known = out.text.len();
            out.text.extend(fold_char(c));
            if out.text.len() == known {
                // An accent on its own belongs to the letter before it.
                let letter = out.from.last().map(|l| l.0);
                out.from
                    .iter_mut()
                    .rev()
                    .take_while(|l| Some(l.0) == letter)
                    .for_each(|l| l.1 = end);
            }
            out.from.resize(out.text.len(), (at, end));
            at = end;
        }
        out
    }
    fn span(&self, start: usize, length: usize) -> (u32, u32) {
        (self.from[start].0, self.from[start + length - 1].1)
    }
}

/// Mistakes allowed in a word. Numbers have to be right: 2025 isn't 2026.
fn allowed(word: &[char]) -> u8 {
    match word.len() {
        _ if word.iter().any(|c| c.is_numeric()) => 0,
        0..=3 => 0,
        4..=5 => 1,
        _ => 2,
    }
}

/// Mistakes between a word and the start of a token, if there are few enough.
/// Counts a missing, extra, wrong or swapped letter as one.
fn mistakes(word: &[char], token: &[char], limit: u8) -> Option<u8> {
    let limit_at = usize::from(limit);
    if limit == 0 || token.len() + limit_at < word.len() {
        return None;
    }
    let same_start = word[0] == token[0];
    let swapped = token.len() > 1 && word[0] == token[1] && word[1] == token[0];
    if !same_start && !swapped && word.len() < 5 {
        return None;
    }
    // One mistake can't leave both of the first two letters wrong.
    if limit == 1 && !same_start && !swapped {
        let second = token.get(1);
        if word[1] != token[0] && second != Some(&word[0]) && second != Some(&word[1]) {
            return None;
        }
    }
    let token = &token[..token.len().min(word.len() + limit_at)];
    let width = token.len() + 1;
    let mut before = vec![0usize; width];
    let mut above: Vec<usize> = (0..width).collect();
    for (i, a) in word.iter().enumerate() {
        let mut row = vec![i + 1; width];
        for (j, b) in token.iter().enumerate() {
            let mut best = (above[j] + usize::from(a != b)).min(above[j + 1] + 1).min(row[j] + 1);
            if i > 0 && j > 0 && *a == token[j - 1] && word[i - 1] == *b {
                best = best.min(before[j - 1] + 1);
            }
            row[j + 1] = best;
        }
        before = std::mem::replace(&mut above, row);
    }
    // Still typing, so the rest of the token doesn't count against it.
    let best = above[word.len().saturating_sub(limit_at)..].iter().min().copied()?;
    let allowed = if same_start { limit_at } else { 1 };
    (best <= allowed).then_some(best as u8)
}

fn closest<'t>(word: &[char], tokens: &'t [Token], limit: u8) -> Option<(u8, &'t Token)> {
    tokens
        .iter()
        .filter_map(|t| Some((mistakes(word, &t.letters, limit)?, t)))
        .min_by_key(|(edits, t)| (*edits, t.letters.len().abs_diff(word.len())))
}

struct Word {
    text: String,
    letters: Vec<char>,
    limit: u8,
}

pub struct Search(Vec<Word>);

impl Search {
    pub fn new(words: &str) -> Option<Self> {
        let words: Vec<Word> = fold(words)
            .split_whitespace()
            .map(|text| {
                let letters: Vec<char> = text.chars().filter(|c| c.is_alphanumeric()).collect();
                Word { text: text.to_owned(), limit: allowed(&letters), letters }
            })
            .collect();
        (!words.is_empty()).then_some(Self(words))
    }

    pub fn find(&self, subject: &Subject) -> Option<Found> {
        let name = Mapped::new(subject.name);
        let name_tokens = tokens(subject.name);
        let labels: Vec<String> =
            subject.tags.iter().chain(subject.collections).map(|l| fold(l)).collect();
        let text = fold(subject.text);
        let kind = fold(subject.kind);
        let mut text_tokens = None;
        let mut found = Found { rank: STARTS_WORD, ..Found::default() };

        for word in &self.0 {
            let (rank, edits) = if let Some(rank) = in_name(word, &name, &name_tokens, &mut found) {
                (rank, 0)
            } else if labels.iter().any(|l| l.contains(&word.text)) || kind.contains(&word.text) {
                (ELSEWHERE, 0)
            } else if let Some(at) = text.find(&word.text) {
                found.snippet.get_or_insert_with(|| {
                    around(subject.text, text[..at].chars().count(), word.text.chars().count())
                });
                (ELSEWHERE, 0)
            } else if let Some((edits, token)) = closest(&word.letters, &name_tokens, word.limit) {
                found.hits.push((token.start, token.end));
                (CLOSE_NAME, edits)
            } else if let Some(edits) = labels
                .iter()
                .filter_map(|l| Some(closest(&word.letters, &tokens(l), word.limit)?.0))
                .min()
            {
                (CLOSE_NAME, edits)
            } else {
                // Long texts hold many words, so only one mistake is forgiven here.
                let tokens = text_tokens.get_or_insert_with(|| tokens(&text));
                let (edits, token) = closest(&word.letters, tokens, word.limit.min(1))?;
                found.snippet.get_or_insert_with(|| {
                    around(subject.text, characters_before(&text, token.start), token.letters.len())
                });
                (CLOSE_ELSEWHERE, edits)
            };
            found.rank = found.rank.min(rank);
            found.edits += edits;
            found.close |= edits > 0;
        }
        found.hits.sort_unstable();
        found.hits.dedup();
        Some(found)
    }
}

fn characters_before(text: &str, utf16: u32) -> usize {
    let mut at = 0;
    text.chars()
        .take_while(|c| {
            at += c.len_utf16() as u32;
            at <= utf16
        })
        .count()
}

fn in_name(word: &Word, name: &Mapped, tokens: &[Token], found: &mut Found) -> Option<u8> {
    let starts =
        |at: usize| !name.text[..at].chars().next_back().is_some_and(char::is_alphanumeric);
    let places = || name.text.match_indices(&word.text).map(|(at, _)| at);
    if let Some(at) = places().find(|&at| starts(at)).or_else(|| places().next()) {
        found.hits.push(name.span(at, word.text.len()));
        return Some(if starts(at) { STARTS_WORD } else { IN_NAME });
    }
    // "lakehouse" for "Lake house", "wifi" for "Wi-Fi".
    if word.letters.len() < 4 {
        return None;
    }
    for first in 0..tokens.len() {
        let mut rest = word.letters.as_slice();
        for token in &tokens[first..] {
            let length = rest.len().min(token.letters.len());
            if token.letters[..length] != rest[..length] {
                break;
            }
            rest = &rest[length..];
            if rest.is_empty() {
                found.hits.push((tokens[first].start, token.end));
                return Some(IN_NAME);
            }
        }
    }
    None
}

/// The words around a match, on one line.
fn around(text: &str, at: usize, length: usize) -> String {
    const BEFORE: usize = 18;
    let mut start = at.saturating_sub(BEFORE);
    if start > 0 {
        // Begin at a word, unless that would skip the match itself.
        let skipped = text.chars().skip(start).take(at - start).position(char::is_whitespace);
        start = skipped.map_or(start, |n| start + n + 1);
    }
    let piece: String = text.chars().skip(start).take(at - start + length + 60).collect();
    let line = piece.split_whitespace().collect::<Vec<_>>().join(" ");
    let more = text.chars().take(start).any(|c| !c.is_whitespace());
    if more { format!("…{line}") } else { line }
}

/// Best first, keeping the order given among equals. Loose matches are
/// dropped when there's something better.
pub fn settle<T>(items: &mut Vec<T>, found: impl Fn(&T) -> &Found) {
    let exact = items.iter().any(|i| !found(i).close);
    let fewest = items.iter().map(|i| found(i).edits).min().unwrap_or(0);
    items.retain(|i| {
        let f = found(i);
        !f.close || (f.rank == CLOSE_NAME && f.edits == 1) || (!exact && f.edits == fewest)
    });
    items.sort_by_key(|i| {
        let f = found(i);
        (std::cmp::Reverse(f.rank), f.edits)
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find(words: &str, name: &str, text: &str) -> Option<Found> {
        Search::new(words)?.find(&Subject { name, tags: &[], collections: &[], text, kind: "" })
    }
    fn marked(words: &str, name: &str) -> Vec<String> {
        let units: Vec<u16> = name.encode_utf16().collect();
        let hits = find(words, name, "").map(|f| f.hits).unwrap_or_default();
        hits.iter()
            .map(|&(a, b)| String::from_utf16(&units[a as usize..b as usize]).unwrap())
            .collect()
    }

    #[test]
    fn common_typing_mistakes_still_find_things() {
        for (typed, name) in [
            ("pasport", "Passport scan.pdf"),
            ("pasprt", "Passport scan.pdf"),
            ("passprot", "Passport scan.pdf"),
            ("psasport", "Passport scan.pdf"),
            ("oassport", "Passport scan.pdf"),
            ("reciept", "Receipt March"),
            ("recie", "Receipt March"),
            ("birthdya sogn", "Birthday song.mp4"),
            ("hoem", "Home Wi-Fi"),
            ("agremeent", "Rental agreement 2026.pdf"),
        ] {
            let found = find(typed, name, "").unwrap_or_else(|| panic!("{typed} finds {name}"));
            assert!(found.close, "{typed}");
        }
    }

    #[test]
    fn different_words_and_numbers_stay_different() {
        for (typed, name) in [
            ("card", "Garden, first frost.jpg"),
            ("bank", "Blue tank"),
            ("cat", "Car insurance"),
            ("2025", "Tax 2026.pdf"),
            ("img1001", "IMG_1002.jpg"),
            ("note", "Code"),
            ("harbour", "Garden"),
        ] {
            assert_eq!(find(typed, name, ""), None, "{typed} isn't {name}");
        }
    }

    #[test]
    fn exact_matches_ignore_case_accents_and_gaps() {
        for (typed, name) in [
            ("cafe", "Café plans"),
            ("CAFÉ", "Cafe\u{301} plans"),
            ("wifi", "Home Wi-Fi"),
            ("lakehouse", "Lake house, morning.jpg"),
            ("scan pass", "Passport scan.pdf"),
            ("port", "Passport scan.pdf"),
            ("पासपोर्ट", "मेरा पासपोर्ट"),
        ] {
            let found = find(typed, name, "").unwrap_or_else(|| panic!("{typed} finds {name}"));
            assert!(!found.close, "{typed}");
        }
        assert!(find("herd", "Other day", "").is_none(), "gaps only close from a word's start");
    }

    #[test]
    fn highlights_cover_what_matched_in_the_original() {
        assert_eq!(marked("cafe", "🌰 Café plans"), ["Café"]);
        assert_eq!(marked("cafe", "🌰 Cafe\u{301}"), ["Cafe\u{301}"]);
        assert_eq!(marked("pasport", "Passport scan.pdf"), ["Passport"]);
        assert_eq!(marked("wifi", "Home Wi-Fi"), ["Wi-Fi"]);
        assert_eq!(marked("straße", "Straße 5"), ["Straße"]);
    }

    #[test]
    fn snippets_show_where_else_it_matched() {
        let text = "The spare key is with Ines at number 14.\nShe's home most evenings.";
        let snippet = |words| find(words, "Key", text).unwrap().snippet.unwrap();
        assert_eq!(snippet("ines"), "…key is with Ines at number 14. She's home most evenings.");
        assert!(snippet("nubmer").contains("number 14"));
        assert_eq!(find("key", "Key", text).unwrap().snippet, None);
    }

    #[test]
    fn better_matches_come_first_and_noise_goes() {
        let subjects = [("Reciept, misfiled", ""), ("Letters", "a receipt"), ("My receipt", "")];
        let search = |words: &str| {
            let mut out: Vec<_> = subjects
                .iter()
                .filter_map(|(name, text)| Some((*name, find(words, name, text)?)))
                .collect();
            settle(&mut out, |i| &i.1);
            out.into_iter().map(|i| i.0).collect::<Vec<_>>()
        };
        assert_eq!(search("receipt"), ["My receipt", "Letters", "Reciept, misfiled"]);
        assert_eq!(search("letterz"), ["Letters"]);
        assert!(search("xylophone").is_empty());

        // Easily confused, so the near miss only shows when it's all there is.
        let mut both = vec![find("passport", "Password list", "").unwrap()];
        settle(&mut both, |f| f);
        assert_eq!(both.len(), 1);
        both.push(find("passport", "Passport scan.pdf", "").unwrap());
        settle(&mut both, |f| f);
        assert!(both.len() == 1 && !both[0].close);
    }

    proptest::proptest! {
        #[test]
        fn any_input_is_safe_and_hits_stay_inside(words in ".{0,24}", name in ".{0,40}", text in ".{0,80}") {
            if let Some(found) = find(&words, &name, &text) {
                let length = name.encode_utf16().count() as u32;
                for (start, end) in found.hits {
                    proptest::prop_assert!(start < end && end <= length);
                }
            }
        }
    }
}
