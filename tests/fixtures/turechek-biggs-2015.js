// Turechek, W. W., and Biggs, A. R. 2015. Maryblyt v. 7.1 for Windows: An improved fire blight forecasting program for apples and pears. Plant Health Progress 16:16-22. doi:10.1094/PHP-RS-14-0046.
// Transcribed from Tables 1 and 2 for testing. Table 1 example 3, 4/15 is printed `++-+H` in the paper;
// the H and W characters are swapped (EIP is 12, so H cannot be met, and 0.11 in of rain meets W).
// We test the corrected `+-++H`; the rating H is unchanged.

// Table 1 rows: every row is a bloom day. ch = accumulated degree-hours over the window ("DH").
export const T1 = {
  1: [
    { date: '4/21', max: 81, min: 53, wet: 0, ch: 144, eip: 73, bhwtr: '+--+M' },
    { date: '4/22', max: 85, min: 53, wet: 0, ch: 312, eip: 158, bhwtr: '++-+H' },
    { date: '4/23', max: 63, min: 52, wet: 0, ch: 208, eip: 105, bhwtr: '++--M' },
    { date: '4/24', max: 60, min: 48, wet: 0.07, ch: 104, eip: 53, bhwtr: '+-+-M' },
    { date: '4/25', max: 63, min: 42, wet: 0, ch: 0, eip: 0, bhwtr: '+---L' },
    { date: '4/26', max: 67, min: 43, wet: 0, ch: 0, eip: 0, bhwtr: '+---L' },
    { date: '4/27', max: 64, min: 40, wet: 0, ch: 0, eip: 0, bhwtr: '+---L' },
    { date: '4/28', max: 55, min: 39, wet: 0.01, ch: 0, eip: 0, bhwtr: '+-+-M' },
    { date: '4/29', max: 79, min: 37, wet: 0, ch: 96, eip: 48, bhwtr: '+---L' },
  ],
  2: [
    { date: '4/21', max: 64, min: 46, wet: 0.13, ch: 0, eip: 0, bhwtr: '+-+-M' },
    { date: '4/22', max: 50, min: 35, wet: 0.23, ch: 0, eip: 0, bhwtr: '+-+-M' },
    { date: '4/23', max: 54, min: 30, wet: 0.01, ch: 0, eip: 0, bhwtr: '+-+-M' },
    { date: '4/24', max: 69, min: 30, wet: 0, ch: 0, eip: 0, bhwtr: '+---L' },
    { date: '4/25', max: 71, min: 45, wet: 0, ch: 24, eip: 12, bhwtr: '+---L' },
    { date: '4/26', max: 79, min: 40, wet: 0, ch: 120, eip: 61, bhwtr: '+---L' },
    { date: '4/27', max: 85, min: 46, wet: 0, ch: 264, eip: 133, bhwtr: '++-+H' },
    { date: '4/28', max: 79, min: 49, wet: 0, ch: 360, eip: 182, bhwtr: '++-+H' },
    { date: '4/29', max: 77, min: 54, wet: 0.02, ch: 432, eip: 218, bhwtr: '++++I' },
    { date: '4/30', max: 80, min: 44, wet: 0, ch: 432, eip: 218, bhwtr: '++-+H' },
    { date: '5/1', max: 77, min: 54, wet: 0.01, ch: 384, eip: 194, bhwtr: '++++I' },
    { date: '5/2', max: 56, min: 39, wet: 0, ch: 192, eip: 96, bhwtr: '+---L' },
  ],
  3: [
    { date: '4/14', max: 65, min: 53, wet: 0, ch: 0, eip: 0, bhwtr: '+---L' },
    { date: '4/15', max: 70, min: 51, wet: 0.11, ch: 24, eip: 12, bhwtr: '+-++H' },
    { date: '4/16', max: 64, min: 38, wet: 0, ch: 16, eip: 8, bhwtr: '+-+-M' },
    { date: '4/17', max: 80, min: 46, wet: 0, ch: 112, eip: 57, bhwtr: '+--+M' },
    { date: '4/18', max: 86, min: 69, wet: 0, ch: 400, eip: 202, bhwtr: '++-+H' },
    { date: '4/19', max: 88, min: 63, wet: 0, ch: 648, eip: 327, bhwtr: '++-+H' },
    { date: '4/20', max: 88, min: 58, wet: 0, ch: 768, eip: 388, bhwtr: '++-+H' },
    { date: '4/21', max: 87, min: 65, wet: 0, ch: 744, eip: 376, bhwtr: '++-+H' },
    { date: '4/22', max: 84, min: 65, wet: 0, ch: 720, eip: 364, bhwtr: '++-+H' },
    { date: '4/23', max: 74, min: 50, wet: 0, ch: 552, eip: 279, bhwtr: '++-+H' },
    { date: '4/24', max: 68, min: 49, wet: 0.07, ch: 312, eip: 158, bhwtr: '+++-H' },
    { date: '4/25', max: 82, min: 53, wet: 0.01, ch: 456, eip: 230, bhwtr: '++++I' },
    { date: '4/26', max: 81, min: 58, wet: 0.01, ch: 360, eip: 182, bhwtr: '++++I' },
    { date: '4/27', max: 70, min: 56, wet: 0, ch: 336, eip: 170, bhwtr: '++-+H' },
    { date: '4/28', max: 71, min: 42, wet: 0, ch: 192, eip: 97, bhwtr: '+---L' },
    { date: '4/29', max: 80, min: 49, wet: 0, ch: 312, eip: 158, bhwtr: '++-+H' },
    { date: '4/30', max: 81, min: 58, wet: 0, ch: 312, eip: 158, bhwtr: '++-+H' },
  ],
};

// Table 2 (example 3, no spray). win is empty where the paper leaves it blank.
export const T2 = {
  '4/21': { win: '4/19', dd40: 36, dh65: 264, ch: 744, eip: 376 },
  '4/22': { win: '4/20', dd40: 34, dh65: 240, ch: 720, eip: 364 },
  '4/23': { win: '4/21', dd40: 22, dh65: 48, ch: 552, eip: 279 },
  '4/24': { win: '4/22', dd40: 18, dh65: 24, ch: 312, eip: 158 },
  '4/25': { win: '', dd40: 28, dh65: 144, ch: 456, eip: 230 },
  '4/26': { win: '4/23', dd40: 30, dh65: 144, ch: 360, eip: 182 },
  '4/27': { win: '4/24', dd40: 23, dh65: 24, ch: 336, eip: 170 },
  '4/28': { win: '4/26', dd40: 16, dh65: 24, ch: 192, eip: 97 },
  '4/29': { win: '', dd40: 24, dh65: 120, ch: 312, eip: 158 },
  '4/30': { win: '4/27', dd40: 30, dh65: 144, ch: 312, eip: 158 },
};

// Table 2 (example 3, antibiotic spray on 4/25 at 100% and at 90% efficacy). win is empty where the paper
// leaves it blank (a repeat of the row above). The paper's DD40/DH65 spray-day cells (0, and 0 or 14) are not transcribed.
export const T2_SPRAY_100 = {
  '4/21': { win: '4/19', ch: 744, eip: 376 },
  '4/22': { win: '4/20', ch: 720, eip: 364 },
  '4/23': { win: '4/21', ch: 552, eip: 279 },
  '4/24': { win: '4/22', ch: 312, eip: 158 },
  '4/25': { win: '', ch: 0, eip: 0 },
  '4/26': { win: '4/25', ch: 144, eip: 73 },
  '4/27': { win: '', ch: 168, eip: 85 },
  '4/28': { win: '', ch: 192, eip: 97 },
  '4/29': { win: '', ch: 312, eip: 158 },
  '4/30': { win: '4/27', ch: 312, eip: 158 },
};

export const T2_SPRAY_90 = {
  '4/21': { win: '4/19', ch: 744, eip: 376 },
  '4/22': { win: '4/20', ch: 720, eip: 364 },
  '4/23': { win: '4/21', ch: 552, eip: 279 },
  '4/24': { win: '4/22', ch: 312, eip: 158 },
  '4/25': { win: '', ch: 46, eip: 23 },
  '4/26': { win: '4/25', ch: 190, eip: 96 },
  '4/27': { win: '', ch: 214, eip: 108 },
  '4/28': { win: '', ch: 238, eip: 120 },
  '4/29': { win: '', ch: 358, eip: 181 },
  '4/30': { win: '4/27', ch: 312, eip: 158 },
};
