---
title: BlueMarkdown sample
tags: [demo, test]
---

# BlueMarkdown sample

This file shows what the viewer can render: **bold**, *italic*, ~~removed~~, `inline code`, a [web link](https://commonmark.org), a [link to another file](notes/persian.md) and a [link to a heading](#code). See README.md for more, and a footnote.[^1]

![A blue wave](images/wave.svg)

## Lists

- First item
- Second item
  1. Nested one
  2. Nested two
- [x] Finished task
- [ ] Open task

## Code

```rust
/// Finds the longest word.
fn longest(words: &[&str]) -> Option<String> {
    let limit = 42;
    words.iter().max_by_key(|w| w.len()).map(|w| format!("{w}: {limit}"))
}
```

```python
class Reader:
    def __init__(self, path: str = "notes.md"):
        self.path = path  # keep the path
```

## Table

| System | Engine | Installer | Size |
|:-------|:-------|:---------:|-----:|
| macOS | WebKit | `.dmg` | 12 |
| Ubuntu | WebKitGTK | `.deb` | 9 |
| Windows | WebView2 | `.exe` | 7 |

## Math

Inline math such as $e^{i\pi} + 1 = 0$ sits in the text, while $5 and $10 stay prices.

$$
\int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
$$

## Diagram

```mermaid
flowchart LR
  A[Markdown file] --> B{Has math?}
  B -->|yes| C[Load KaTeX]
  B -->|no| D[Show page]
  C --> D
```

## Notes

> A plain quote with some text.

> [!WARNING]
> A warning block, with **bold** text.

> [!TIP]
> A helpful tip.

[^1]: The footnote text.
