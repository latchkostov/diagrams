## Your own traffic, from a CSV file

Drop a CSV of times and requests on the canvas, or right on a source, and the source plays that traffic in Live. Exports
from Grafana, CloudWatch, Datadog, Prometheus tools and spreadsheets work, with commas, semicolons or tabs.

You see which column was read as what, and can change it. What the file doesn't say, you're asked: whether its numbers are
per second, per minute or per row, or whether 12/01/2026 is December 1 or January 12. Every answer shows the peak it would
give. An access log or a list of orders works too, with each row as one request.

The curve becomes a few ordinary traffic stages that you can edit, drawn over your file so you see how close they are. The
highest rate, its time and the average rate are kept. A day plays in two minutes by default. The rates stay real, but a
backlog has far less time to build up, so you can also play the busiest ten minutes at their real length.

The file is read on your device and isn't kept: only the stages are saved. One undo removes them. **Traffic from a CSV
file…** is also in a source's right-click menu and in Ctrl+K, and **From a CSV file…** is in the simulation editor.
