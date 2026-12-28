'use strict';

const FIELD = {
  width: 432, height: 768, left: 25, right: 407, escapeY: 214, ceiling: 178,
  launchX: 216, launchY: 700, radius: 17, shotRadius: 13,
  shotSpeed: 810, maxAim: 1.25, maxFrame: 0.04, points: 100,
};

const COLORS = {
  P: { light: '#ffd4e4', body: '#f7619f', deep: '#a71a63', mark: 'heart' },
  B: { light: '#d1f8ff', body: '#49c9fa', deep: '#1164a6', mark: 'drop' },
  G: { light: '#e3ffd1', body: '#72df92', deep: '#17744c', mark: 'leaf' },
  Y: { light: '#fff6bd', body: '#ffc455', deep: '#a66014', mark: 'star' },
  V: { light: '#f4dcff', body: '#b888fa', deep: '#6745b0', mark: 'moon' },
};

// Each wave contains [horizontal center, color, bubble count] for every cluster on that wave.
// The first wave starts on screen. Later waves enter from the tub at interval-second offsets.
const STAGES = [
  { name: 'First Dip', speed: 28, interval: 3.6, goal: 18, waves: [
    [[110,'P',3],[308,'B',3]], [[135,'B',4],[315,'P',3]], [[210,'P',5]], [[95,'P',3],[327,'B',4]],
  ] },
  { name: 'Soap Suds', speed: 33, interval: 3.3, goal: 23, waves: [
    [[86,'G',3],[222,'P',3],[345,'B',3]], [[116,'B',4],[310,'G',4]], [[205,'P',5]], [[105,'G',3],[323,'B',4]],
  ] },
  { name: 'Lemon Splash', speed: 38, interval: 3.1, goal: 27, waves: [
    [[105,'Y',4],[314,'B',4]], [[85,'P',3],[215,'B',3],[346,'Y',3]], [[119,'B',5],[315,'Y',4]], [[210,'P',5]],
  ] },
  { name: 'Mint Foam', speed: 43, interval: 3.0, goal: 30, waves: [
    [[100,'G',5],[318,'Y',4]], [[81,'B',3],[218,'Y',4],[352,'G',3]], [[121,'G',5],[307,'B',5]], [[215,'Y',5]],
  ] },
  { name: 'Lilac Tide', speed: 48, interval: 2.9, goal: 32, waves: [
    [[88,'V',4],[220,'P',3],[346,'B',4]], [[116,'B',5],[309,'V',4]], [[82,'P',3],[220,'V',3],[351,'B',3]], [[214,'P',5],[341,'V',3]],
  ] },
  { name: 'Peach Current', speed: 52, interval: 2.8, goal: 35, waves: [
    [[86,'P',3],[215,'Y',4],[348,'G',3]], [[111,'G',5],[319,'P',5]], [[87,'Y',4],[216,'G',4],[351,'P',3]], [[121,'P',5],[314,'Y',5]],
  ] },
  { name: 'Rainbow Rinse', speed: 56, interval: 2.65, goal: 38, waves: [
    [[86,'V',4],[219,'B',4],[345,'Y',4]], [[111,'P',5],[322,'G',5]], [[88,'Y',4],[217,'V',4],[348,'P',4]], [[106,'G',5],[312,'B',5]], [[217,'Y',4]],
  ] },
  { name: 'Foam Rush', speed: 61, interval: 2.5, goal: 43, waves: [
    [[86,'Y',4],[215,'P',4],[347,'V',4]], [[106,'B',5],[322,'Y',5]], [[84,'G',4],[216,'V',4],[351,'B',4]], [[116,'P',5],[313,'G',5]], [[99,'V',4],[328,'Y',4]],
  ] },
  { name: 'Prism Swell', speed: 67, interval: 2.35, goal: 48, waves: [
    [[83,'P',4],[214,'G',4],[349,'V',4]], [[87,'B',4],[216,'Y',4],[346,'P',4]], [[110,'V',5],[316,'Y',5]], [[82,'G',4],[217,'P',4],[350,'B',4]], [[111,'B',5],[318,'G',5]],
  ] },
  { name: 'Big Bubble Finale', speed: 73, interval: 2.2, goal: 56, waves: [
    [[83,'V',4],[215,'Y',4],[349,'P',4]], [[86,'G',4],[219,'B',4],[347,'V',4]], [[109,'P',5],[319,'Y',5]], [[85,'V',4],[215,'G',4],[348,'B',4]], [[110,'B',5],[321,'P',5]], [[84,'G',4],[216,'Y',4],[347,'V',4]],
  ] },
];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
