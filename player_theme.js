'use strict';
function normalizeTheme(){return 'dark';}
function blurAmount(){return 18;}
function glassDepth(value){
 return Number.isFinite(value)?Math.min(94,Math.max(65,Math.round(value))):79;
}
module.exports={normalizeTheme,blurAmount,glassDepth};
