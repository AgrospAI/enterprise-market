import { checkHistory, didsInHistory } from '../../pages/api/chat/_history'

const REAL = `did:ope:${'a'.repeat(64)}`
const GONE = `did:ope:${'c'.repeat(64)}`
const FAKE = 'did:ope:20250612-porcine-health-welfare'
const link = (did: string) =>
  `[X](https://market.agrospai.udl.cat/asset/${did})`

describe('didsInHistory', () => {
  it('reads only assistant answers, most recent first, without repeats', () => {
    expect(
      didsInHistory([
        { role: 'user', content: `what is ${GONE}?` },
        { role: 'assistant', content: `${link(FAKE)} and ${link(REAL)}` },
        { role: 'assistant', content: link(REAL) }
      ])
    ).toEqual([REAL, FAKE])
  })
})

describe('checkHistory', () => {
  const mcp = {
    callTool: jest.fn(async (_name: string, args: Record<string, unknown>) =>
      args.did === REAL
        ? {
            text: '',
            isError: false,
            structured: {
              asset: {
                did: REAL,
                name: 'Real',
                services: [
                  { type: 'access', price: { type: 'free', amount: '0' } }
                ]
              }
            }
          }
        : { text: 'Asset not found', isError: true, structured: undefined }
    )
  }

  it('says which earlier assets exist, with their facts, and which do not', async () => {
    const result = await checkHistory(
      [
        { role: 'user', content: 'pigs' },
        {
          role: 'assistant',
          content: `${link(REAL)} ${link(FAKE)} ${link(GONE)}`
        }
      ],
      mcp
    )
    const { checkedNow } = JSON.parse(result as string)
    expect(checkedNow).toEqual([
      expect.objectContaining({
        did: REAL,
        exists: true,
        name: 'Real',
        services: [{ access: 'download', price: 'free' }]
      }),
      { did: FAKE, exists: false },
      { did: GONE, exists: false }
    ])
    // A DID that is not well formed is never looked up.
    expect(mcp.callTool).not.toHaveBeenCalledWith('get_asset', { did: FAKE })
  })

  it('says nothing without earlier assets', async () => {
    expect(
      await checkHistory([{ role: 'user', content: 'hola' }], mcp)
    ).toBeUndefined()
  })
})

describe('rewriteHistory', () => {
  const { rewriteHistory, UNRELIABLE_ANSWER } = jest.requireActual(
    '../../pages/api/chat/_history'
  )
  it('removes lines with assets that do not exist and annotates real ones', () => {
    const result = JSON.stringify({
      checkedNow: [
        {
          did: REAL,
          exists: true,
          name: 'Real',
          services: [{ access: 'download', price: 'free' }]
        },
        { did: FAKE, exists: false }
      ]
    })
    const [user, answer] = rewriteHistory(
      [
        { role: 'user', content: 'pigs' },
        {
          role: 'assistant',
          content: `Hay 2:\n- ${link(REAL)} cuesta 25\n- ${link(
            FAKE
          )} inventado`
        }
      ],
      result
    )
    expect(user.content).toBe('pigs')
    expect(answer.content).toContain('[checked now: "Real" — free, download]')
    expect(answer.content).not.toContain(FAKE)
    expect(answer.content).toContain('removed by the server')
    expect(answer.content.endsWith(UNRELIABLE_ANSWER)).toBe(true)
    // Its figures are hidden too, but not the ones inside links.
    expect(answer.content).toContain('Hay [unverified]:')
    expect(answer.content).toContain(link(REAL))
  })

  it('leaves an answer that named only real assets unflagged', () => {
    const result = JSON.stringify({
      checkedNow: [{ did: REAL, exists: true, name: 'Real', services: [] }]
    })
    const [, answer] = rewriteHistory(
      [
        { role: 'user', content: 'pigs' },
        { role: 'assistant', content: `Hay 1:\n- ${link(REAL)}` }
      ],
      result
    )
    expect(answer.content).not.toContain(UNRELIABLE_ANSWER)
  })
})

describe('mustLookUp', () => {
  const { mustLookUp } = jest.requireActual('../../pages/api/chat/_loop')
  it('is required on follow-ups and on messages naming an asset or a DID', () => {
    expect(mustLookUp([{ role: 'user', content: 'datasets de vino' }])).toBe(
      false
    )
    expect(
      mustLookUp([{ role: 'user', content: 'detalles de "Red Wine Dataset"' }])
    ).toBe(true)
    expect(mustLookUp([{ role: 'user', content: `qué es ${FAKE}` }])).toBe(true)
    expect(
      mustLookUp([
        { role: 'user', content: 'hola' },
        { role: 'assistant', content: 'hola' },
        { role: 'user', content: 'y de cerdos?' }
      ])
    ).toBe(true)
  })
  it.each([
    'lista mis assets',
    'Which algorithms have I published?',
    'quins datasets tinc publicats?',
    'show my datasets',
    'listame los assets que tengo en propiedad',
    'qué datasets tengo?',
    'quins algoritmes tinc?',
    'What assets do I own?',
    'los activos míos'
  ])('is required when the user asks about their own: %s', (content) => {
    expect(mustLookUp([{ role: 'user', content }])).toBe(true)
  })
  it.each([
    'datasets de vino',
    'hola',
    'what can you do?',
    // Asked for first, before any tool: which parcel it is.
    'dame el NDVI de mi parcela',
    'tengo una parcela en Lleida'
  ])('is not required for a first message that is not: %s', (content) => {
    expect(mustLookUp([{ role: 'user', content }])).toBe(false)
  })
  it('is not required for a message carrying job results', () => {
    expect(
      mustLookUp([
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'results', attachment: { jobId: 'x' } }
      ])
    ).toBe(false)
  })
})
