import net from 'node:net'

/** A port that is free now. Random numbers can hit one in use by another suite, or one that fetch refuses, such as 5060. */
export const freePort = () => new Promise<number>((ok, no) => {
  const s = net.createServer().once('error', no)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => ok(port)) })
})
