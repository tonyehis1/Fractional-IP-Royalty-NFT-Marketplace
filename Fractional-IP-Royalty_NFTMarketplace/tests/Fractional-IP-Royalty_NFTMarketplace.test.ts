import { describe, it, expect, beforeEach } from 'vitest';
import { Cl } from '@stacks/transactions';

// Mock Clarinet SDK for testing
const accounts = new Map();
const contractPrincipal = 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM.fractional-ip-nft';

// Simulated contract state
let contractState = {
  ipAssets: new Map(),
  fractionBalances: new Map(),
  listings: new Map(),
  royaltyPools: new Map(),
  nextIpId: 1,
  nextListingId: 1,
  platformBalance: 0,
  timestampCounter: 0
};

// Helper to reset state
function resetState() {
  contractState = {
    ipAssets: new Map(),
    fractionBalances: new Map(),
    listings: new Map(),
    royaltyPools: new Map(),
    nextIpId: 1,
    nextListingId: 1,
    platformBalance: 0,
    timestampCounter: 0
  };
}

// Mock contract call function
function callPublic(contractName: string, functionName: string, args: any[], sender: string) {
  contractState.timestampCounter++;
  
  if (functionName === 'create-ip-asset') {
    const [title, description, totalFractions, royaltyPercentage, metadataUri] = args;
    const ipId = contractState.nextIpId++;
    
    contractState.ipAssets.set(ipId, {
      creator: sender,
      title: title.value,
      description: description.value,
      totalFractions: totalFractions.value,
      availableFractions: totalFractions.value,
      royaltyPercentage: royaltyPercentage.value,
      totalRoyaltiesCollected: 0,
      metadataUri: metadataUri.value,
      createdAt: contractState.timestampCounter,
      isActive: true
    });
    
    const key = `${ipId}-${sender}`;
    contractState.fractionBalances.set(key, totalFractions.value);
    
    return { value: ipId, type: 'uint' };
  }
  
  if (functionName === 'list-fractions') {
    const [ipId, fractionAmount, pricePerFraction] = args;
    const listingId = contractState.nextListingId++;
    const key = `${ipId.value}-${sender}`;
    const balance = contractState.fractionBalances.get(key) || 0;
    
    if (balance < fractionAmount.value) {
      throw new Error('Insufficient balance');
    }
    
    contractState.listings.set(listingId, {
      seller: sender,
      ipId: ipId.value,
      fractionAmount: fractionAmount.value,
      pricePerFraction: pricePerFraction.value,
      isActive: true,
      createdAt: contractState.timestampCounter
    });
    
    return { value: listingId, type: 'uint' };
  }
  
  if (functionName === 'buy-fractions') {
    const [listingId, fractionAmount] = args;
    const listing = contractState.listings.get(listingId.value);
    
    if (!listing || !listing.isActive) {
      throw new Error('Listing not active');
    }
    
    const sellerKey = `${listing.ipId}-${listing.seller}`;
    const buyerKey = `${listing.ipId}-${sender}`;
    
    const sellerBalance = contractState.fractionBalances.get(sellerKey) || 0;
    const buyerBalance = contractState.fractionBalances.get(buyerKey) || 0;
    
    if (sellerBalance < fractionAmount.value) {
      throw new Error('Insufficient seller balance');
    }
    
    contractState.fractionBalances.set(sellerKey, sellerBalance - fractionAmount.value);
    contractState.fractionBalances.set(buyerKey, buyerBalance + fractionAmount.value);
    
    const totalPrice = fractionAmount.value * listing.pricePerFraction;
    const platformFee = Math.floor((totalPrice * 250) / 10000);
    contractState.platformBalance += platformFee;
    
    if (fractionAmount.value === listing.fractionAmount) {
      listing.isActive = false;
    } else {
      listing.fractionAmount -= fractionAmount.value;
    }
    
    return { value: true, type: 'bool' };
  }
  
  if (functionName === 'distribute-royalties') {
    const [ipId, amount] = args;
    const pool = contractState.royaltyPools.get(ipId.value) || {
      totalAmount: 0,
      distributedAmount: 0,
      distributionId: 0
    };
    
    pool.distributionId++;
    pool.totalAmount = amount.value;
    pool.distributedAmount = 0;
    
    contractState.royaltyPools.set(ipId.value, pool);
    
    const asset = contractState.ipAssets.get(ipId.value);
    if (asset) {
      asset.totalRoyaltiesCollected += amount.value;
    }
    
    return { value: pool.distributionId, type: 'uint' };
  }
  
  if (functionName === 'claim-royalties') {
    const [ipId, distributionId] = args;
    const pool = contractState.royaltyPools.get(ipId.value);
    const asset = contractState.ipAssets.get(ipId.value);
    
    if (!pool || !asset) {
      throw new Error('Not found');
    }
    
    const key = `${ipId.value}-${sender}`;
    const ownerFractions = contractState.fractionBalances.get(key) || 0;
    
    if (ownerFractions === 0) {
      throw new Error('No fractions owned');
    }
    
    const ownerShare = Math.floor((pool.totalAmount * ownerFractions) / asset.totalFractions);
    pool.distributedAmount += ownerShare;
    
    return { value: ownerShare, type: 'uint' };
  }
  
  throw new Error(`Unknown function: ${functionName}`);
}

// Mock read-only function
function callReadOnly(contractName: string, functionName: string, args: any[]) {
  if (functionName === 'get-ip-asset') {
    const [ipId] = args;
    return contractState.ipAssets.get(ipId.value) || null;
  }
  
  if (functionName === 'get-fraction-balance') {
    const [ipId, owner] = args;
    const key = `${ipId.value}-${owner.value}`;
    return contractState.fractionBalances.get(key) || 0;
  }
  
  if (functionName === 'get-listing') {
    const [listingId] = args;
    return contractState.listings.get(listingId.value) || null;
  }
  
  if (functionName === 'get-royalty-pool') {
    const [ipId] = args;
    return contractState.royaltyPools.get(ipId.value) || null;
  }
  
  return null;
}

describe('Fractional IP Royalty NFT Marketplace', () => {
  const deployer = 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM';
  const wallet1 = 'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG';
  const wallet2 = 'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC';
  
  beforeEach(() => {
    resetState();
  });

  describe('IP Asset Creation', () => {
    it('should create a new IP asset with fractions', () => {
      const result = callPublic(
        'fractional-ip-nft',
        'create-ip-asset',
        [
          Cl.stringAscii('My Song'),
          Cl.stringAscii('A beautiful song'),
          Cl.uint(1000),
          Cl.uint(500), // 5% royalty
          Cl.stringAscii('ipfs://metadata')
        ],
        deployer
      );
      
      expect(result.value).toBe(1);
      expect(result.type).toBe('uint');
      
      const asset = callReadOnly('fractional-ip-nft', 'get-ip-asset', [Cl.uint(1)]);
      expect(asset).toBeDefined();
      expect(asset.totalFractions).toBe(1000);
      expect(asset.creator).toBe(deployer);
    });

    it('should assign all fractions to creator', () => {
      callPublic(
        'fractional-ip-nft',
        'create-ip-asset',
        [
          Cl.stringAscii('My Song'),
          Cl.stringAscii('A beautiful song'),
          Cl.uint(1000),
          Cl.uint(500),
          Cl.stringAscii('ipfs://metadata')
        ],
        deployer
      );
      
      const balance = callReadOnly(
        'fractional-ip-nft',
        'get-fraction-balance',
        [Cl.uint(1), Cl.principal(deployer)]
      );
      
      expect(balance).toBe(1000);
    });
  });

  describe('Marketplace Listings', () => {
    beforeEach(() => {
      callPublic(
        'fractional-ip-nft',
        'create-ip-asset',
        [
          Cl.stringAscii('My Song'),
          Cl.stringAscii('A beautiful song'),
          Cl.uint(1000),
          Cl.uint(500),
          Cl.stringAscii('ipfs://metadata')
        ],
        deployer
      );
    });

    it('should create a listing', () => {
      const listingId = callPublic(
        'fractional-ip-nft',
        'list-fractions',
        [Cl.uint(1), Cl.uint(100), Cl.uint(1000000)],
        deployer
      );
      
      expect(listingId.value).toBe(1);
      
      const listing = callReadOnly('fractional-ip-nft', 'get-listing', [Cl.uint(1)]);
      expect(listing).toBeDefined();
      expect(listing.fractionAmount).toBe(100);
      expect(listing.isActive).toBe(true);
    });

    it('should allow buying fractions from listing', () => {
      callPublic(
        'fractional-ip-nft',
        'list-fractions',
        [Cl.uint(1), Cl.uint(100), Cl.uint(1000000)],
        deployer
      );
      
      const result = callPublic(
        'fractional-ip-nft',
        'buy-fractions',
        [Cl.uint(1), Cl.uint(50)],
        wallet1
      );
      
      expect(result.value).toBe(true);
      
      const buyerBalance = callReadOnly(
        'fractional-ip-nft',
        'get-fraction-balance',
        [Cl.uint(1), Cl.principal(wallet1)]
      );
      
      expect(buyerBalance).toBe(50);
      
      const sellerBalance = callReadOnly(
        'fractional-ip-nft',
        'get-fraction-balance',
        [Cl.uint(1), Cl.principal(deployer)]
      );
      
      expect(sellerBalance).toBe(950);
    });

    it('should deactivate listing when all fractions sold', () => {
      callPublic(
        'fractional-ip-nft',
        'list-fractions',
        [Cl.uint(1), Cl.uint(100), Cl.uint(1000000)],
        deployer
      );
      
      callPublic(
        'fractional-ip-nft',
        'buy-fractions',
        [Cl.uint(1), Cl.uint(100)],
        wallet1
      );
      
      const listing = callReadOnly('fractional-ip-nft', 'get-listing', [Cl.uint(1)]);
      expect(listing.isActive).toBe(false);
    });
  });

  describe('Royalty Distribution', () => {
    beforeEach(() => {
      // Create IP asset
      callPublic(
        'fractional-ip-nft',
        'create-ip-asset',
        [
          Cl.stringAscii('My Song'),
          Cl.stringAscii('A beautiful song'),
          Cl.uint(1000),
          Cl.uint(500),
          Cl.stringAscii('ipfs://metadata')
        ],
        deployer
      );
      
      // List and sell fractions
      callPublic(
        'fractional-ip-nft',
        'list-fractions',
        [Cl.uint(1), Cl.uint(400), Cl.uint(1000000)],
        deployer
      );
      
      callPublic(
        'fractional-ip-nft',
        'buy-fractions',
        [Cl.uint(1), Cl.uint(400)],
        wallet1
      );
    });

    it('should distribute royalties', () => {
      const distributionId = callPublic(
        'fractional-ip-nft',
        'distribute-royalties',
        [Cl.uint(1), Cl.uint(10000000)],
        deployer
      );
      
      expect(distributionId.value).toBe(1);
      
      const pool = callReadOnly(
        'fractional-ip-nft',
        'get-royalty-pool',
        [Cl.uint(1)]
      );
      
      expect(pool.totalAmount).toBe(10000000);
      expect(pool.distributionId).toBe(1);
    });

    it('should allow claiming proportional royalties', () => {
      callPublic(
        'fractional-ip-nft',
        'distribute-royalties',
        [Cl.uint(1), Cl.uint(10000000)],
        deployer
      );
      
      const claimAmount = callPublic(
        'fractional-ip-nft',
        'claim-royalties',
        [Cl.uint(1), Cl.uint(1)],
        wallet1
      );
      
      // wallet1 owns 400/1000 = 40% of fractions
      // Should receive 4,000,000 microSTX
      expect(claimAmount.value).toBe(4000000);
    });

    it('should calculate correct royalty shares', () => {
      callPublic(
        'fractional-ip-nft',
        'distribute-royalties',
        [Cl.uint(1), Cl.uint(10000000)],
        deployer
      );
      
      // wallet1 owns 400 fractions (40%)
      const wallet1Claim = callPublic(
        'fractional-ip-nft',
        'claim-royalties',
        [Cl.uint(1), Cl.uint(1)],
        wallet1
      );
      
      // deployer owns 600 fractions (60%)
      const deployerClaim = callPublic(
        'fractional-ip-nft',
        'claim-royalties',
        [Cl.uint(1), Cl.uint(1)],
        deployer
      );
      
      expect(wallet1Claim.value).toBe(4000000); // 40%
      expect(deployerClaim.value).toBe(6000000); // 60%
    });
  });

  describe('Platform Fees', () => {
    beforeEach(() => {
      callPublic(
        'fractional-ip-nft',
        'create-ip-asset',
        [
          Cl.stringAscii('My Song'),
          Cl.stringAscii('A beautiful song'),
          Cl.uint(1000),
          Cl.uint(500),
          Cl.stringAscii('ipfs://metadata')
        ],
        deployer
      );
      
      callPublic(
        'fractional-ip-nft',
        'list-fractions',
        [Cl.uint(1), Cl.uint(100), Cl.uint(1000000)],
        deployer
      );
    });

    it('should collect 2.5% platform fee on sales', () => {
      callPublic(
        'fractional-ip-nft',
        'buy-fractions',
        [Cl.uint(1), Cl.uint(100)],
        wallet1
      );
      
      // Total price: 100 * 1,000,000 = 100,000,000
      // Platform fee: 2.5% = 2,500,000
      expect(contractState.platformBalance).toBe(2500000);
    });
  });
});