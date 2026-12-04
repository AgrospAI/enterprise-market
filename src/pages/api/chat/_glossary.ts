/**
 * What the market's own words mean, for the chat's system prompt. Without it
 * the model guessed: why the profile shows one more published asset than the
 * catalogue, what "escrow locked funds" or devEURAU are. Each entry follows
 * the market's own copy (content/, the locales and the profile code), so the
 * model explains the market as it is instead of how a generic one works.
 *
 * Kept short: it is sent with every message. A template literal, so the
 * translation extractor does not take it for interface copy.
 */
export const GLOSSARY = `What the market's words mean (use these to explain the market; for a specific asset, still look it up):
- Pontus-X: the European data-space ecosystem, built on Ocean Protocol, that this market belongs to.
- Asset (service offering): a dataset, an algorithm or a SaaS offering. Its DID (did:ope: followed by 64 hex characters) identifies it.
- Data NFT and datatoken: publishing creates a Data NFT (ERC-721) that represents the asset; its owner is the publisher's wallet. Buying access means getting the asset's datatoken.
- Free and paid: a free asset gives its datatoken away (a dispenser), but network fees are still paid. A paid one has a fixed price in a base token (the tokenSymbol of the price in a tool result). EURAU is a euro token; devEURAU is its version on test networks, with no real value. A faucet gives test tokens once every 24 hours.
- Access type: download (the buyer gets the files) or compute (Compute-to-Data: the algorithm runs where the data is, on the provider's Ocean Node, and only the results come back; the data itself is never handed over). Compute jobs can also cost compute resource fees. Job results are kept for 7 days.
- Escrow: the account that pays for compute jobs. Escrow locked funds are reserved for jobs; escrow available funds can be withdrawn from the profile.
- Access duration: how long a buyer can use what they bought without paying again (forever, or a set time).
- Consumer parameters: values the buyer gives when ordering or running a job, such as the SIGPAC parcel of a dataset or the options of an algorithm.
- Lifecycle state: active (the default), temporarily disabled (cannot be ordered for now) or unlisted (hidden from the catalogue and search, but still reachable by its link). Purgatory: an asset or account flagged by Ocean's list-purgatory; it is not shown and nothing can be done with it.
- Profile figures, for the network the wallet is connected to: Published counts the account's assets including unlisted ones, so it can be one or more above what search and list_my_assets return; Sales counts how many times its assets were bought; Downloads counts the assets this account downloaded; Revenue is what its sales earned; Balance is the wallet's balance of the selected token.
- Network: each asset lives on one blockchain network (OP Sepolia here is a test network, marked TEST). The profile counts the network the wallet is on.
- Connecting a wallet and signing in are two steps: connecting shares the address; signing in (a signature, no transaction, no fee) starts the chat's session.
- SSI (self-sovereign identity): the user's or company's DIDs and Verifiable Credentials, kept in an SSI wallet. Some assets only allow wallets or credentials on their allow list.`
