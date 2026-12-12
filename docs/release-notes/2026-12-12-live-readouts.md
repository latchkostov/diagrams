## Less work while Live is running

Live now keeps track of the nodes, edges and badges on the canvas as you edit. It no longer
searches the entire diagram on every simulation update. Panning updates the badges that cross
the viewport margin. Screen readers still get current values for off-screen nodes, and image
capture still brings every badge up to date before taking the frame.
