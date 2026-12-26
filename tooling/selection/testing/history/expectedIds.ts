import type { CommitName } from "./clipFeed.ts";
import type { ObjectFormat } from "./computeObjects.ts";

/**
 * The commit ids that the invented history must have. A change to a file, a
 * parent, a time or a name in the design changes them.
 */
export const expectedIds: Readonly<
  Record<ObjectFormat, Readonly<Record<CommitName, string>>>
> = {
  sha1: {
    first: "bfbed8bc51d758e675948252785489b709a16833",
    split: "738db23d71a478706ef8bac7d8a321c9c6ffc241",
    trunk: "adec9ac2a8bf4710bcac62e2ee71948a798f842d",
    side: "c3d8b57642fd08893cfe2ade01631dc6c48914b6",
    main: "823fc49d2da7a3e23e1226282e8459b5e06bc559",
    nextMain: "7a8a35dd8ebcbd5cf86b3c488654fd643caf8b49",
    query: "777363bd338535b454ac26d971de86b0e58f4da2",
    pinned: "b052856c8e7dd16eb2b959a9ed6716aec1925b55",
    nextPinned: "e8686d624b5fe16ad85da607818ab9cc495c01b6",
    sameFiles: "0fb9ad6a9d6d5cf6058392e839e11e2fa56564a1",
    sibling: "2a2ab47b46f3726683d6aaff41f0e361baf4d9d0",
    otherFirst: "6360082885dd10f47ab62243ff11b130fad4f4ed",
    crissLeft: "f8e9b47cbf57c7078f522969d43ee15c1b937728",
    crissRight: "2403b412131c1fc0d5f3a5b4ba9df5cbb596077c",
    playerAdded: "79db8deca0979541977a1b44ee634c0c35709dca",
    playerMoved: "994cc6456201b9e1075d2c66b1d9468b589d5e57",
    playerRemoved: "7b482228ba05c4bdd701e00eba091cc0b74eae8c",
  },
  sha256: {
    first: "a480af84dcb3879c94b27e9673fe556dd9ae1604e37fd174069b7fa7e5dec6c6",
    split: "6f7cde5a802f3f3f3565cc6ff2d6862256da23610047e1592c76017e85833ec7",
    trunk: "9613e849f5c0764b852d1910dd5d2cad55dc691df65c06f515f9cb3caa2bae8f",
    side: "de13b940185de228c5c6caa4a32820c02da7ca7da2f6536c6347e001defa52c0",
    main: "e4e9c98792c2310f4478b2d42025fe770c32f882eb029ef0a72cbe7b998c5acb",
    nextMain:
      "2c3c4eaaebabb5a05367fe41314cd2670974e58c7c215f4abb89a8b0297ba003",
    query: "e23c7dfe14f21108cc1e0edaaf15cab02d199f5d0123b42870d2c4596468d0a4",
    pinned: "2fd43da5cb392a2370cdabe0822957fb90568dcfd645e267575f35e1ca95e85a",
    nextPinned:
      "36766f7eb4d97cf9ce4f9c20b0b5a3fb5407d40e55fe2c20d7434b2de864e280",
    sameFiles:
      "f510b7298a24345a6a7a9da0665ecc26963951261b11eaa429d23690fc950ebe",
    sibling: "bda65372271d99d057cf60becadd86e33c0eb911084bf9b83f8eccaf73206ac5",
    otherFirst:
      "48abaed70229b03b96f46f6654415a2dc585aba23d8604b90ed975cf6bc574b1",
    crissLeft:
      "1ab8b7920a1580e415a895cdba3256e896d037cd228ca38b0c79a54bbf7fb717",
    crissRight:
      "f0e1298af42ac5cd36d13bec4afb6bce00d722760e66a5e0ed68aae9b7a118de",
    playerAdded:
      "cf180193c0995f4c85a18b283d5fb29a27c19ddf61879551cd7269121fad8919",
    playerMoved:
      "bf2f6833bf943c038954ff3ce7e74f16d636ecb7cb2ca210a8e1650e33b3414a",
    playerRemoved:
      "9843d3707cd0647fae097d3b1fc7ccb621e9024053a4956ef9a23646d53d4467",
  },
};
