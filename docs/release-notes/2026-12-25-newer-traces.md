## Keep a diagram up to date with newer traces

Open a newer trace file while a diagram of the same system is open, and choose **Update this diagram**. You see what
changed in the real system, drawn and as a list, and you tick what to take over. **File → Import from → Newer traces…**
does the same.

- **Your diagram stays yours.** Layout, names, notes, simulations and settings you typed are kept. New components are
  placed beside what calls them. One undo takes everything back.
- **What changed**: new services and calls, and measurements that moved, such as "Latency: 20.6 ms → 60 ms".
- **How sure it is**: each row says how many requests it rests on, then and now. What chance can explain is listed apart
  and not ticked.
- **Not in these traces** isn't "gone". Those parts are listed, and stay unless you tick them. A row says which route table
  or simulation uses it, and what has to go first.
- **Your own values** aren't replaced unasked: something you changed since the last traces is listed under **Changed by
  hand**. There you can also scale a saved simulation to the new rate.
- **Matches** shows which name in the file is which component, and why. It works on hand-drawn diagrams too: "Orders API"
  is `orders-api`. A renamed service is suggested, and you decide. The diagram remembers it for the next file.

The file is read on this device and never uploaded.
