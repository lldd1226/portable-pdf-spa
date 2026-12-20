import { volumes as sourceVolumes } from "./library.js";

const expandRanges = (ranges) => ranges.flatMap(([start, end = start]) =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index));

const resources = {
  6: {
    pages: [[3, 4], [7, 27], [29], [31, 56], [59, 60], [63, 105], [107, 200], [202, 298], [300, 321], [323, 387], [389, 590]],
    pdfFile: "马克思恩格斯文集[第6卷].pdf"
  },
  7: {
    pages: [[3, 4], [7, 26], [29, 30], [33, 34], [37, 157], [159, 233], [235, 460], [462, 493], [495, 501], [503, 508], [510, 523], [525, 536], [538, 696], [698, 917], [919], [921, 955], [957, 1003], [1005, 1008], [1011], [1013, 1030]],
    pdfFile: "马克思恩格斯文集[第7卷].pdf"
  }
};

export const volumes = Object.fromEntries(Object.entries(sourceVolumes).map(([id, volume]) => {
  const resource = resources[id];
  return [id, {
    ...volume,
    pages: expandRanges(resource.pages),
    textDir: volume.textDir,
    pdfFile: `pdf/${resource.pdfFile}`
  }];
}));
