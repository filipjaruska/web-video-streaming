/**
 * The sources the method page cites, in ISO 690: `text` with English connective words, `textCs`
 * with the Czech ones (a, ed., vid., s.) as the thesis bibliography writes them. The order is the
 * order of first citation on the page, and a source's number is its position here, so a new source
 * goes where it is first cited.
 */
export const REFERENCES = [
  {
    id: "aaron2015",
    text: "AARON, Anne, Zhi LI, Megha MANOHARA, Jan DE COCK and David RONCA. Per-Title Encode Optimization. Netflix TechBlog [online]. 14 December 2015 [cited 2026-05-19].",
    textCs:
      "AARON, Anne, Zhi LI, Megha MANOHARA, Jan DE COCK a David RONCA. Per-Title Encode Optimization. Netflix TechBlog [online]. 14. prosinec 2015 [vid. 2026-05-19].",
    href: "https://netflixtechblog.com/per-title-encode-optimization-7e99442b62a2",
  },
  {
    id: "sykora2005",
    text: "SÝKORA, Daniel, Jan BURIÁNEK and Jiří ŽÁRA. Video Codec for Classical Cartoon Animations with Hardware Accelerated Playback. In: George BEBIS, Richard BOYLE, Darko KORACIN and Bahram PARVIN, eds. Advances in Visual Computing [online]. Berlin, Heidelberg: Springer, 2005 [cited 2026-05-21], pp. 43–50. Lecture Notes in Computer Science. ISBN 978-3-540-30750-1.",
    textCs:
      "SÝKORA, Daniel, Jan BURIÁNEK a Jiří ŽÁRA. Video Codec for Classical Cartoon Animations with Hardware Accelerated Playback. In: George BEBIS, Richard BOYLE, Darko KORACIN a Bahram PARVIN, ed. Advances in Visual Computing [online]. Berlin, Heidelberg: Springer, 2005 [vid. 2026-05-21], s. 43–50. Lecture Notes in Computer Science. ISBN 978-3-540-30750-1.",
    href: "https://doi.org/10.1007/11595755_6",
  },
  {
    id: "dale2017",
    text: "DALE, Michael. Improving Video Quality for Crunchyroll and VRV. Ellation Tech [online]. 16 March 2017 [cited 2026-05-08].",
    textCs:
      "DALE, Michael. Improving Video Quality for Crunchyroll and VRV. Ellation Tech [online]. 16. březen 2017 [vid. 2026-05-08].",
    href: "https://medium.com/ellation-tech/improving-video-quality-for-crunchyroll-and-vrv-dd587261a364",
  },
  {
    id: "itu-p910",
    text: "ITU-T. Subjective video quality assessment methods for multimedia applications [online]. Recommendation ITU-T P.910. Geneva: ITU, October 2023.",
    textCs:
      "ITU-T. Subjective video quality assessment methods for multimedia applications [online]. Recommendation ITU-T P.910. Geneva: ITU, říjen 2023.",
    href: "https://www.itu.int/rec/T-REC-P.910-202310-I/en",
  },
  {
    id: "robitza2021",
    text: "ROBITZA, Werner, Rakesh Rao RAMACHANDRA RAO, Steve GÖRING and Alexander RAAKE. Impact of Spatial and Temporal Information on Video Quality and Compressibility. In: 2021 13th International Conference on Quality of Multimedia Experience (QoMEX) [online]. Montreal, QC, Canada: IEEE, 2021, pp. 65–68 [cited 2026-11-06]. ISBN 978-1-6654-3589-5.",
    textCs:
      "ROBITZA, Werner, Rakesh Rao RAMACHANDRA RAO, Steve GÖRING a Alexander RAAKE. Impact of Spatial and Temporal Information on Video Quality and Compressibility. In: 2021 13th International Conference on Quality of Multimedia Experience (QoMEX) [online]. Montreal, QC, Canada: IEEE, 2021, s. 65–68 [vid. 2026-11-06]. ISBN 978-1-6654-3589-5.",
    href: "https://doi.org/10.1109/QoMEX51781.2021.9465452",
  },
  {
    id: "apple-hls",
    text: "APPLE INC. HTTP Live Streaming (HLS) authoring specification for Apple devices. Apple Developer [online]. [cited 2026-10-31].",
    textCs:
      "APPLE INC. HTTP Live Streaming (HLS) authoring specification for Apple devices. Apple Developer [online]. [vid. 2026-10-31].",
    href: "https://developer.apple.com/streaming/hls-authoring-specification-for-apple-devices.html",
  },
  {
    id: "x264",
    text: "VIDEOLAN. x264 [online]. C. VideoLAN.",
    textCs: "VIDEOLAN. x264 [online]. C. VideoLAN.",
    href: "https://code.videolan.org/videolan/x264",
  },
  {
    id: "ffmpeg-h264",
    text: "FFMPEG. Encode/H.264. FFmpeg Wiki [online]. [cited 2026-10-31].",
    textCs: "FFMPEG. Encode/H.264. FFmpeg Wiki [online]. [vid. 2026-10-31].",
    href: "https://trac.ffmpeg.org/wiki/Encode/H.264",
  },
  {
    id: "ortega1998",
    text: "ORTEGA, Antonio and Kannan RAMCHANDRAN. Rate-distortion methods for image and video compression. IEEE Signal Processing Magazine [online]. 1998, 15(6), 23–50. ISSN 1053-5888.",
    textCs:
      "ORTEGA, Antonio a Kannan RAMCHANDRAN. Rate-distortion methods for image and video compression. IEEE Signal Processing Magazine [online]. 1998, 15(6), 23–50. ISSN 1053-5888.",
    href: "https://doi.org/10.1109/79.733495",
  },
  {
    id: "sole2022",
    text: "SOLE, Joel, Mariana AFONSO, Lukáš KRASULA, Zhi LI and Pulkit TANDON. CAMBI, a banding artifact detector. Netflix TechBlog [online]. 22 February 2022 [cited 2026-07-22].",
    textCs:
      "SOLE, Joel, Mariana AFONSO, Lukáš KRASULA, Zhi LI a Pulkit TANDON. CAMBI, a banding artifact detector. Netflix TechBlog [online]. 22. únor 2022 [vid. 2026-07-22].",
    href: "https://netflixtechblog.com/cambi-a-banding-artifact-detector-96777ae12fe2",
  },
  {
    id: "tandon2021",
    text: "TANDON, Pulkit, Mariana AFONSO, Joel SOLE and Lukáš KRASULA. CAMBI: Contrast-aware Multiscale Banding Index [online]. arXiv. 29 January 2021 [cited 2026-11-06]. arXiv:2102.00079 [eess.IV].",
    textCs:
      "TANDON, Pulkit, Mariana AFONSO, Joel SOLE a Lukáš KRASULA. CAMBI: Contrast-aware Multiscale Banding Index [online]. arXiv. 29. leden 2021 [vid. 2026-11-06]. arXiv:2102.00079 [eess.IV].",
    href: "https://doi.org/10.48550/arXiv.2102.00079",
  },
  {
    id: "cambi-docs",
    text: "NETFLIX. CAMBI documentation (vmaf/resource/doc/cambi.md). GitHub [online]. [cited 2026-07-22].",
    textCs:
      "NETFLIX. CAMBI documentation (vmaf/resource/doc/cambi.md). GitHub [online]. [vid. 2026-07-22].",
    href: "https://github.com/Netflix/vmaf/blob/master/resource/doc/cambi.md",
  },
  {
    id: "ghasempour2025",
    text: "GHASEMPOUR, Mohammad, Hadi AMIRPOUR and Christian TIMMERER. Two-Pass Encoding for Live Video Streaming. In: NAB Broadcast Engineering and IT (BEIT) Conference. 2025.",
    textCs:
      "GHASEMPOUR, Mohammad, Hadi AMIRPOUR a Christian TIMMERER. Two-Pass Encoding for Live Video Streaming. In: NAB Broadcast Engineering and IT (BEIT) Conference. 2025.",
    href: null,
  },
  {
    id: "li2016",
    text: "LI, Zhi, Anne AARON, Ioannis KATSAVOUNIDIS, Anush MOORTHY and Megha MANOHARA. Toward A Practical Perceptual Video Quality Metric. Netflix TechBlog [online]. 6 June 2016 [cited 2026-07-22].",
    textCs:
      "LI, Zhi, Anne AARON, Ioannis KATSAVOUNIDIS, Anush MOORTHY a Megha MANOHARA. Toward A Practical Perceptual Video Quality Metric. Netflix TechBlog [online]. 6. červen 2016 [vid. 2026-07-22].",
    href: "https://netflixtechblog.com/toward-a-practical-perceptual-video-quality-metric-653f208b9652",
  },
  {
    id: "bjontegaard2001",
    text: "BJØNTEGAARD, Gisle. Calculation of average PSNR differences between RD-curves [online]. VCEG document VCEG-M33. Austin, TX: ITU-T SG16 Q.6 Video Coding Experts Group (VCEG), 2001.",
    textCs:
      "BJØNTEGAARD, Gisle. Calculation of average PSNR differences between RD-curves [online]. VCEG document VCEG-M33. Austin, TX: ITU-T SG16 Q.6 Video Coding Experts Group (VCEG), 2001.",
    href: "https://www.itu.int/wftp3/av-arch/video-site/0104_Aus/VCEG-M33",
  },
  {
    id: "herglotz2022",
    text: "HERGLOTZ, Christian, Matthias KRANZLER, Ruben MONS and André KAUP. Beyond Bjøntegaard: Limits of Video Compression Performance Comparisons. In: 2022 IEEE International Conference on Image Processing (ICIP) [online]. Bordeaux, France: IEEE, 2022, pp. 46–50 [cited 2026-10-31]. ISBN 978-1-6654-9620-9.",
    textCs:
      "HERGLOTZ, Christian, Matthias KRANZLER, Ruben MONS a André KAUP. Beyond Bjøntegaard: Limits of Video Compression Performance Comparisons. In: 2022 IEEE International Conference on Image Processing (ICIP) [online]. Bordeaux, France: IEEE, 2022, s. 46–50 [vid. 2026-10-31]. ISBN 978-1-6654-9620-9.",
    href: "https://doi.org/10.1109/ICIP46576.2022.9897912",
  },
  {
    id: "spiteri2020",
    text: "SPITERI, Kevin, Rahul URGAONKAR and Ramesh K. SITARAMAN. BOLA: Near-Optimal Bitrate Adaptation for Online Videos. IEEE/ACM Transactions on Networking [online]. 2020, 28(4), 1698–1711. ISSN 1063-6692.",
    textCs:
      "SPITERI, Kevin, Rahul URGAONKAR a Ramesh K. SITARAMAN. BOLA: Near-Optimal Bitrate Adaptation for Online Videos. IEEE/ACM Transactions on Networking [online]. 2020, 28(4), 1698–1711. ISSN 1063-6692.",
    href: "https://doi.org/10.1109/TNET.2020.2996964",
  },
  {
    id: "qin2019",
    text: "QIN, Yanyuan, Shuai HAO, Krishna R. PATTIPATI, Feng QIAN, Subhabrata SEN, Bing WANG and Chaoqun YUE. Quality-aware strategies for optimizing ABR video streaming QoE and reducing data usage. In: Proceedings of the 10th ACM Multimedia Systems Conference (MMSys ’19) [online]. Amherst, MA: ACM, 2019, pp. 189–200 [cited 2026-07-22]. ISBN 978-1-4503-6297-9.",
    textCs:
      "QIN, Yanyuan, Shuai HAO, Krishna R. PATTIPATI, Feng QIAN, Subhabrata SEN, Bing WANG a Chaoqun YUE. Quality-aware strategies for optimizing ABR video streaming QoE and reducing data usage. In: Proceedings of the 10th ACM Multimedia Systems Conference (MMSys ’19) [online]. Amherst, MA: ACM, 2019, s. 189–200 [vid. 2026-07-22]. ISBN 978-1-4503-6297-9.",
    href: "https://doi.org/10.1145/3304109.3306231",
  },
] as const satisfies ReadonlyArray<{
  id: string;
  text: string;
  textCs: string;
  href: string | null;
}>;

export type ReferenceId = (typeof REFERENCES)[number]["id"];

/** A source's number on the page, from 1. */
export function referenceNumber(id: ReferenceId): number {
  return REFERENCES.findIndex((reference) => reference.id === id) + 1;
}
