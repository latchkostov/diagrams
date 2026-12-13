## Compare expectation outcomes in Checks

People can already count lost messages with Run simulations. A run can lose
nothing and still miss a target. The collapsed Expectations line shows counts
beside the same action. Expanding it shows each simulation’s elapsed time,
sample scale when applicable, outcomes and up to three failed labels.

Run again keeps its keyboard position. The disclosure follows it, with text for
each outcome and a bounded scroll area so the findings remain reachable. It
adds no canvas control. With many findings, Chromium squeezed the 24 px button
into a 6 px strip. The action area now keeps its height while the findings
list scrolls. No expectations means no new line.

The worker reads the engine’s final verdicts in the existing pass. A run cut
short keeps all targets unresolved, even those reached before the cutoff.
Skipped simulations keep their existing explanations. The results follow
the same edit and Undo rules as loss evidence, stay out of the document and
agent reports, and leave warning counts unchanged.
