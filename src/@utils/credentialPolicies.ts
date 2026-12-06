import type { Credential } from 'src/@types/ddo/Credentials'
import { isCredentialPolicyBased } from './credentials'

/** Remove an empty vp_policies array so the DDO stays clean. */
function cleanupVpPolicies(value: any): void {
  if (!value.vp_policies || value.vp_policies.length === 0) {
    delete value.vp_policies
  }
}

/**
 * DDO → editor/presenter form.
 *
 * `request_credentials[].policies` arrives in one of two encodings:
 *  - a JSON string (what the editor used to write), or
 *  - a plain policy object ({ policy: 'dynamic', args: { … } }).
 * Both are accepted; strings are parsed, objects are kept untouched. Dropping
 * objects here is what made the asset view report `policies: []`.
 */
export function parseCredentialPolicies(credentials: Credential) {
  if (!credentials) {
    return
  }
  credentials.allow = credentials?.allow?.map((credential) => {
    if (isCredentialPolicyBased(credential)) {
      credential.values = credential.values.map((value) => {
        value.request_credentials = value.request_credentials?.map(
          (requestCredentials) => {
            if (requestCredentials.policies) {
              requestCredentials.policies = requestCredentials.policies
                .map((policy) => {
                  if (typeof policy !== 'string') return policy
                  try {
                    return JSON.parse(policy)
                  } catch (error) {
                    console.error('Could not parse credential policy', error)
                    return policy
                  }
                })
                .filter((policy) => policy !== undefined && policy !== null)
            }
            return requestCredentials
          }
        )
        cleanupVpPolicies(value)
        return value
      })
    }
    return credential
  })
}

/**
 * editor/publish form → DDO.
 *
 * Policies are persisted as JSON objects (the format the DDO and the verifier
 * consume). Legacy JSON strings are parsed so re-saving normalises them too.
 */
export function stringifyCredentialPolicies(credentials: Credential) {
  if (!credentials) {
    return
  }

  credentials.allow = credentials?.allow?.map((credential) => {
    if (isCredentialPolicyBased(credential)) {
      credential.values = credential.values.map((value) => {
        value.request_credentials = value.request_credentials?.map(
          (requestCredentials) => {
            requestCredentials.policies = requestCredentials.policies
              .map((policy) => {
                if (typeof policy !== 'string') return policy
                try {
                  return JSON.parse(policy)
                } catch (error) {
                  console.error('Could not normalise credential policy', error)
                  return undefined
                }
              })
              .filter((policy) => policy !== undefined)
            return requestCredentials
          }
        )

        cleanupVpPolicies(value)
        return value
      })
    }
    return credential
  })
}
