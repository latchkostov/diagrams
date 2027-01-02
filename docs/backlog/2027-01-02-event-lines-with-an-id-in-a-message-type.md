## An event line whose message type holds " #42 ("

`src/live/eventWords.test.ts`, "cuts a line at the right place whatever the names are", fails now and then. It draws random
names, and one seed shows it every time: `{ seed: 1815016439, path: "997:0:3:8:6:6" }`. It failed on master `daf2108e` too.

The message type there is `Orders #42 ( Orders`, in message 42. The line is cut at the first " #42 (", inside the type. The
test keeps that text out of the other component's name, because nothing can tell the two apart, but not out of the type.
Either the test leaves such types out too, or the engine gives the parts of a line separately and nothing has to be cut.
A person sees it only with a type that holds its own message's number.
