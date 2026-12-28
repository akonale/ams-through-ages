/** Building id to its address today, such as "Bloemgracht 87–91". */
export type Addresses = Record<string, string>;

/** The page works without addresses, so a failed download gives an empty list. */
export async function loadAddresses(url: string): Promise<Addresses> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load addresses (${response.status})`);
    return (await response.json()) as Addresses;
  } catch (error) {
    console.warn('Showing no addresses:', error);
    return {};
  }
}
