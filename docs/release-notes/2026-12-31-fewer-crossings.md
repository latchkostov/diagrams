## Fewer crossings

Lines cross less often, so it's easier to see where one goes.

- **Collapse a boundary**, or **Collapse all**: lines leave and enter the cards on the sides where they cross least. Over the
  examples with every boundary collapsed, 59 crossings became 35. Expand, and every line is as it was.
- **Auto-layout** tries several orders for the components, and lays out each boundary by itself, then keeps the picture
  that is easiest to follow. Boundaries no longer lie over each other or around components they don't hold in most
  examples. A long row of boundaries can turn or break in two, so names stay readable when all of it is on the screen.
- **Tidy up**, **imports** (Mermaid, Compose, Kubernetes, AsyncAPI, Terraform, traces) and diagrams laid out for **AI
  agents** in the app do the same.

The new layout is used only when it's better than the one you would have had, and pressing Auto-layout again never makes it
worse. Above 150 connections or components you get the same layout as before, because comparing takes too long there.

Nothing moves by itself. A saved diagram opens as you left it, and the sides and bends you chose stay. Undo takes a
layout back in one step.
