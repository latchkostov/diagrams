## Language downloads and first-view cost

Compared two production builds against `e0525872` with all 37 languages enabled. Sizes are the
sum of individually compressed JavaScript chunks at gzip level 9. The core catalog arrives first.
A complete language includes every optional surface, even those a typical session never opens.

| Download                 | Before (B) | After (B) | Budget (B) | Remaining (B) |
| ------------------------ | ---------: | --------: | ---------: | ------------: |
| Arabic core              |     36,445 |    33,366 |     38,000 |         4,634 |
| Complete Arabic          |     95,908 |    90,245 |     97,500 |         7,255 |
| Startup                  |    163,613 |   163,687 |    177,000 |        13,313 |
| Canvas including startup |    369,389 |   369,559 |    383,000 |        13,441 |
| Additional Live code     |    124,127 |   124,154 |    135,000 |        10,846 |

Russian now has the largest core catalog at 33,492 bytes. Arabic remains the largest complete
language. All three application downloads already cleared the 8,192-byte advisory margin on the
base revision. The extra numeric IDs cost 74 bytes at startup, included in the 170-byte increase
through first canvas, and 27 more bytes on entering Live.

English fallback stays in the calling code. The catalog boundaries, visible text, keyboard flow,
right-to-left layout, retry controls and language switching behavior are unchanged. No new UI
or requests are needed. The full downloadable skill ZIP is 827,556 bytes against its unchanged
835,000-byte cap. The English-only skill modules and approved directory files match the base revision.
