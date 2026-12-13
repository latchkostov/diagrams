## Keep language switching out of English-only viewers

The offline HTML and embedded viewers always start in English. A lazy import
for additional interface translations pulled the app’s language picker and
styles into both viewers. Both imports now resolve to the same small stub when
catalogs are disabled. The app still loads translations on demand.

The hook test passed with the new import alone, but both viewer builds still
included the language loader. Giving the resolver priority in English-only
builds fixed both outputs without changing the order of message rewriting.
The build tests check the rendered modules and CSS.

The downloadable ZIP went from 827,252 to 823,934 bytes on the capacity
comparison branch, a saving of 3,318 bytes with the same size limit and reserve.
There are no changes to viewer controls or the diagram format.
