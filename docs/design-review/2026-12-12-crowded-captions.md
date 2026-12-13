## Place captions in a crowded frame

A connection caption can stay in place, grow to an 11 px text size, slide
along its own route, fall back to its original size or hide if it cannot fit.
Focus used to scan every card and placed label on some of these attempts.
A second cost appeared when many labels shared a route. Every search returned
the same large collection of original label positions and paths.

The frame now indexes route segments, cards and badges, solid obstacles and
label positions. Each attempt searches only the proposed ink rectangle. The
grid moves with the diagram so panning a long route across empty cells cannot
consume its search allowance. A wide search around the whole route could
lose readable text even on a sparse diagram. Card subtitles reuse the segment
index when testing whether they can grow.

Each lookup has 256 units for grid cells and entry visits. A crowded position
can decline enlargement, including at hubs with many curved segments. The next
position gets a fresh allowance. A failed check against a hard obstacle rejects
that position. At the original size the label prefers a slot clear of other
labels’ starting positions, falling back to the nearest free slot. Hidden captions
keep the measured font and dimensions of any successful enlargement. They
skip fallback searches and never move or block another caption.

### Evidence

Five synthetic workloads grow from 64 to 512 competing captions. Two arrange
groups of four at 75% zoom, another uses Focus at 125%, and two share a
corridor with a separate caption that must remain enlarged. They check
sliding, visible ink, overlap and hiding without offscreen pins.

Four workloads exceeded the existing 24× operation limit before the change.
At 125% in Focus the work grew 48.2×. With the change all five grow by
about 7.3–8.0×, with one to three reads after a batch of layout writes at each size.
The probe now includes changes to visibility attributes as well as styles.
The probe counts operations. It does not measure elapsed browser time.

Separate tests check an enlarged caption past 300 obstacles, two pan offsets
on a long diagonal, and the preference for keeping later labels’ homes free.
No diagram geometry, stored routes or controls change.
