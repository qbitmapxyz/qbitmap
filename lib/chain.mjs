// Robinhood Chain constants. Addresses checked on-chain 2026-12-15 (code present; Permit2 name from Sourcify).
export const CHAIN_ID = 4663;
export const RPC = process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com';
export const EXPLORER = 'https://robinhoodchain.blockscout.com';
export const RH = {
  WETH: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
  USDG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  FEED_ETH_USD: '0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9',
  FEED_USDG_USD: '0x61B7e5650328764B076A108EFF5fa7282a1B9aD2',
  PERMIT2: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
};
export const TOPIC = {
  APPROVAL: '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
  APPROVAL_FOR_ALL: '0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31',
  // Permit2: Approval(owner, token, spender, amount, expiration) and Permit(owner, token, spender, amount, expiration, nonce)
  P2_APPROVAL: '0xda9fa7c1b00402c17d0161b249b1ab8bbec047c5a52207b9c112deffd817036b',
  P2_PERMIT: '0xc6a377bfc4eb120024a8ac08eef205be16b817020812c73223e81d1bdb9708ec',
};
export const SEL = {
  balanceOf: '0x70a08231', allowance: '0xdd62ed3e', p2allowance: '0x927da105',
  latestRoundData: '0xfeaf968c', owner: '0x8da5cb5b', getOwners: '0xa0e67e2b', getThreshold: '0xe75235b8',
};
// Most-approved spenders, tallied from 24 sampled windows of Approval logs (scripts/top-spenders.mjs, 2026-12-15).
// Lite mode checks live allowances against these when no indexer key is set.
export const COMMON_SPENDERS = `0x000000000022d473030f116ddee9f6b43ac78ba3 0x0000000000001ff3684f28c67538d4d072c22734 0xcaf681a66d020601342297493863e78c959e5cb2
0x0005ea38eb0a69d1253508ebdbdb9ea8cb26b5ef 0xf6e38128e52697cbb0ac0ede42b1212b669c8b20 0x1d1b9865dc6f515715a701080c9f28f96dfcf1f7
0x4857db576ee0e45f10525ec59527bfd10beec60b 0x6131b5fae19ea4f9d964eac0408e4408b66337b5 0x89e5db8b5aa49aa85ac63f691524311aeb649eba
0xb83475b5da95602419deec1de4b0992bff5e432f 0xb74f216f8d0ac555a5f69c30b9235efc9cad516d 0xce016353fa93e5c3cd2d04328df38addf1a5425e
0x73991a25c818bf1f1128deaab1492d45638de0d3 0xb103e78440dd300afdcf4e775de9b8d58ba1e930 0x4993bcd6daf959c9c7d0244823b6a9279843710c
0x4cd00e387622c35bddb9b4c962c136462338bc31 0x195627f03fe2668d65c763cd39eec45b1d76c8ee 0xae3ad02157f5a125cc293299ce69b4106769b5e8
0x5567954cd026cebfe486062cb75848e0f1c12e58 0x65050a9b7e5075a2ba5ced7b1b64ee66262c40dc 0xf87f813e77326e821b95be3866136b688a95bde9
0xda753f6c941a7da5b1b1bbf50fa74fc4d554a81b 0x196348c1c3d709aea52f9481fe8093aab07041ba 0x5399d94d2cab7c252a6034042e1917a0e5e17a18
0x445914aeff69dc4d1eeb5a3ca2f23ff20c3170fb 0x30446f3fe295f9137272502dcea6fdf1e5d8eb13 0x006102b16a04c20306a28b652745d3973d7d24fa
0xd6d35b56237a05afd4cd7e441226fefc3f78c4e6 0xb477751b76cf82d00a686a1232f5fcd772414af3 0x12e28a37f5a0288219a65529aa125118810ead0d
0xbeeff033f34c046626b8d0a041844c5d1a5409dd 0x9b86f2a57c693d7c3013992cb4d858f4c3dd32f0 0x7c6170426522a38184f0f06628af963e4554afab
0x9c6bb5a227e5acdd994c4fdc9dc400781a25e4d4 0x603206d6105217dd972e4ab30676a220ca393346 0x42170295f1173c9e5874ea9d00c6d137e1a4f53d
0xe00df0c04a068578069595048793d84677123af2 0x05cdae36e0cb8ba1d16becfe92b9bfd1fe861a93 0x02201e6f13c41506c7bb635d7543f98826229ab7
0xa0955ae34c5ab7310fc1e69c7968bd25e2c72bdd`.split(/\s+/);
