import type { Credential } from 'src/@types/ddo/Credentials'
import {
  parseCredentialPolicies,
  stringifyCredentialPolicies
} from '@utils/credentialPolicies'

const policyObject = {
  policy: 'dynamic',
  args: {
    policy_name: 'SpanishEntity',
    opa_server: 'https://ssi-opa-server:8181',
    policy_query: 'data',
    rules: {
      rego: [
        'package data.SpanishEntity',
        '',
        'default allow := false',
        '',
        'allow if {',
        '  lower(input.credentialData.credentialSubject["gx:headquartersAddress"]["gx:countryCode"]) == lower(input.parameter.param1)',
        '}'
      ].join('\n')
    },
    argument: { param1: 'ES' }
  }
}

function credentialsWith(policies: any[]): Credential {
  return {
    match_deny: 'any',
    allow: [
      {
        type: 'SSIpolicy',
        values: [
          {
            request_credentials: [
              { type: 'gx:LegalPerson', format: 'jwt_vc_json', policies }
            ],
            vp_policies: [],
            vc_policies: []
          }
        ]
      }
    ]
  } as Credential
}

const policiesOf = (credentials: Credential): any[] =>
  (credentials.allow[0] as any).values[0].request_credentials[0].policies

describe('credential policy encoding', () => {
  it('keeps policy objects when parsing (asset view)', () => {
    const credentials = credentialsWith([policyObject])
    parseCredentialPolicies(credentials)
    expect(policiesOf(credentials)).toEqual([policyObject])
  })

  it('parses legacy JSON strings into objects when parsing', () => {
    const credentials = credentialsWith([JSON.stringify(policyObject)])
    parseCredentialPolicies(credentials)
    expect(policiesOf(credentials)).toEqual([policyObject])
  })

  it('persists policy objects when saving (edit/publish)', () => {
    const credentials = credentialsWith([policyObject])
    stringifyCredentialPolicies(credentials)
    expect(typeof policiesOf(credentials)[0]).toBe('object')
    expect(policiesOf(credentials)[0]).toEqual(policyObject)
  })

  it('normalises legacy strings to objects when saving', () => {
    const credentials = credentialsWith([JSON.stringify(policyObject)])
    stringifyCredentialPolicies(credentials)
    expect(policiesOf(credentials)[0]).toEqual(policyObject)
  })
})
