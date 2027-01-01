<script setup lang="ts">
/**
 * The empty 3D table as a picture, shown until the live one draws its first
 * frame. Both pictures are renders of lounge/scene.js with nobody seated, and
 * the sizes below follow its frame(), so the live table fades in on top of
 * itself: a tall screen fits the table to its width; a wide one fits it to the
 * height, until the screen is too narrow for the table's width.
 */
import { TABLE_TALL, TABLE_WIDE, TALL_SCREEN } from '../utils/tablePoster'
</script>

<template>
  <picture class="table-poster">
    <source :media="TALL_SCREEN" :srcset="TABLE_TALL" />
    <img :src="TABLE_WIDE" alt="" />
  </picture>
</template>

<style scoped>
/* The same layer as the live table (.ptl). */
.table-poster {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: #040405;
  overflow: hidden;
}

.table-poster img {
  position: absolute;
  top: 50%;
  left: 50%;
  max-width: none;
  width: auto;
  height: min(100%, 100vw / 1.79);
  transform: translate(-50%, -50%);
}

/* Wider than the picture: its sides fade out. */
@media (min-aspect-ratio: 22/10) {
  .table-poster img {
    -webkit-mask-image: linear-gradient(to right, transparent, #000 12%, #000 88%, transparent);
    mask-image: linear-gradient(to right, transparent, #000 12%, #000 88%, transparent);
  }
}

/* Narrower than the table: the picture stops short of the top and bottom, so its edges fade out. */
@media (max-aspect-ratio: 179/100) {
  .table-poster img {
    -webkit-mask-image: linear-gradient(transparent, #000 12%, #000 88%, transparent);
    mask-image: linear-gradient(transparent, #000 12%, #000 88%, transparent);
  }
}

@media (max-aspect-ratio: 9/10) {
  .table-poster img {
    width: 100%;
    height: auto;
  }
}
</style>
