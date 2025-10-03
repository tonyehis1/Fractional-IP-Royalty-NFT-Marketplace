;; Fractional IP Royalty NFT Marketplace
;; A marketplace for fractionalizing IP rights and distributing royalties

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-unauthorized (err u102))
(define-constant err-already-exists (err u103))
(define-constant err-insufficient-balance (err u104))
(define-constant err-invalid-fraction (err u105))
(define-constant err-listing-not-active (err u106))
(define-constant err-invalid-price (err u107))
(define-constant err-transfer-failed (err u108))
(define-constant err-no-royalties (err u109))
(define-constant err-invalid-percentage (err u110))

;; Platform fee (2.5%)
(define-constant platform-fee u250)
(define-constant fee-denominator u10000)

;; Data Variables
(define-data-var next-ip-id uint u1)
(define-data-var next-listing-id uint u1)
(define-data-var platform-balance uint u0)
(define-data-var timestamp-counter uint u0)

;; Data Maps

;; IP Asset Registry
(define-map ip-assets
    uint
    {
        creator: principal,
        title: (string-ascii 100),
        description: (string-ascii 500),
        total-fractions: uint,
        available-fractions: uint,
        royalty-percentage: uint,
        total-royalties-collected: uint,
        metadata-uri: (string-ascii 256),
        created-at: uint,
        is-active: bool
    }
)

;; Fractional Ownership
(define-map fraction-balances
    {ip-id: uint, owner: principal}
    uint
)

;; Marketplace Listings
(define-map listings
    uint
    {
        seller: principal,
        ip-id: uint,
        fraction-amount: uint,
        price-per-fraction: uint,
        is-active: bool,
        created-at: uint
    }
)

;; Royalty Distribution Pool
(define-map royalty-pools
    uint
    {
        total-amount: uint,
        distributed-amount: uint,
        distribution-id: uint
    }
)

;; Track claimed royalties per distribution
(define-map royalty-claims
    {ip-id: uint, distribution-id: uint, owner: principal}
    bool
)

;; Helper Functions

;; Get and increment timestamp counter
(define-private (get-timestamp)
    (begin
        (var-set timestamp-counter (+ (var-get timestamp-counter) u1))
        (var-get timestamp-counter)
    )
)

;; Calculate platform fee
(define-private (calculate-fee (amount uint))
    (/ (* amount platform-fee) fee-denominator)
)

;; Calculate net amount after fee
(define-private (calculate-net-amount (amount uint))
    (- amount (calculate-fee amount))
)

;; Public Functions

;; Create a new IP asset with fractions
(define-public (create-ip-asset 
    (title (string-ascii 100))
    (description (string-ascii 500))
    (total-fractions uint)
    (royalty-percentage uint)
    (metadata-uri (string-ascii 256)))
    (let
        (
            (ip-id (var-get next-ip-id))
            (timestamp (get-timestamp))
        )
        ;; Validate inputs
        (asserts! (> total-fractions u0) err-invalid-fraction)
        (asserts! (<= royalty-percentage u10000) err-invalid-percentage)
        
        ;; Create IP asset
        (map-set ip-assets ip-id
            {
                creator: tx-sender,
                title: title,
                description: description,
                total-fractions: total-fractions,
                available-fractions: total-fractions,
                royalty-percentage: royalty-percentage,
                total-royalties-collected: u0,
                metadata-uri: metadata-uri,
                created-at: timestamp,
                is-active: true
            }
        )
        
        ;; Assign all fractions to creator initially
        (map-set fraction-balances
            {ip-id: ip-id, owner: tx-sender}
            total-fractions
        )
        
        ;; Increment IP ID
        (var-set next-ip-id (+ ip-id u1))
        
        (ok ip-id)
    )
)

;; List fractions for sale
(define-public (list-fractions 
    (ip-id uint)
    (fraction-amount uint)
    (price-per-fraction uint))
    (let
        (
            (listing-id (var-get next-listing-id))
            (owner-balance (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: tx-sender})))
            (timestamp (get-timestamp))
        )
        ;; Validate listing
        (asserts! (is-some (map-get? ip-assets ip-id)) err-not-found)
        (asserts! (>= owner-balance fraction-amount) err-insufficient-balance)
        (asserts! (> fraction-amount u0) err-invalid-fraction)
        (asserts! (> price-per-fraction u0) err-invalid-price)
        
        ;; Create listing
        (map-set listings listing-id
            {
                seller: tx-sender,
                ip-id: ip-id,
                fraction-amount: fraction-amount,
                price-per-fraction: price-per-fraction,
                is-active: true,
                created-at: timestamp
            }
        )
        
        ;; Increment listing ID
        (var-set next-listing-id (+ listing-id u1))
        
        (ok listing-id)
    )
)

;; Buy fractions from listing
(define-public (buy-fractions (listing-id uint) (fraction-amount uint))
    (let
        (
            (listing (unwrap! (map-get? listings listing-id) err-not-found))
            (seller (get seller listing))
            (ip-id (get ip-id listing))
            (price-per-fraction (get price-per-fraction listing))
            (available-amount (get fraction-amount listing))
            (total-price (* fraction-amount price-per-fraction))
            (platform-fee-amount (calculate-fee total-price))
            (seller-amount (- total-price platform-fee-amount))
            (seller-balance (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: seller})))
            (buyer-balance (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: tx-sender})))
        )
        ;; Validate purchase
        (asserts! (get is-active listing) err-listing-not-active)
        (asserts! (<= fraction-amount available-amount) err-insufficient-balance)
        (asserts! (>= seller-balance fraction-amount) err-insufficient-balance)
        (asserts! (not (is-eq tx-sender seller)) err-unauthorized)
        
        ;; Transfer payment to seller
        (try! (stx-transfer? seller-amount tx-sender seller))
        
        ;; Transfer platform fee
        (try! (stx-transfer? platform-fee-amount tx-sender contract-owner))
        (var-set platform-balance (+ (var-get platform-balance) platform-fee-amount))
        
        ;; Update fraction balances
        (map-set fraction-balances
            {ip-id: ip-id, owner: seller}
            (- seller-balance fraction-amount)
        )
        (map-set fraction-balances
            {ip-id: ip-id, owner: tx-sender}
            (+ buyer-balance fraction-amount)
        )
        
        ;; Update or close listing
        (if (is-eq fraction-amount available-amount)
            (map-set listings listing-id (merge listing {is-active: false}))
            (map-set listings listing-id (merge listing {fraction-amount: (- available-amount fraction-amount)}))
        )
        
        (ok true)
    )
)

;; Cancel a listing
(define-public (cancel-listing (listing-id uint))
    (let
        (
            (listing (unwrap! (map-get? listings listing-id) err-not-found))
        )
        (asserts! (is-eq tx-sender (get seller listing)) err-unauthorized)
        (asserts! (get is-active listing) err-listing-not-active)
        
        (map-set listings listing-id (merge listing {is-active: false}))
        (ok true)
    )
)

;; Distribute royalties to an IP asset
(define-public (distribute-royalties (ip-id uint) (amount uint))
    (let
        (
            (ip-asset (unwrap! (map-get? ip-assets ip-id) err-not-found))
            (current-pool (default-to 
                {total-amount: u0, distributed-amount: u0, distribution-id: u0}
                (map-get? royalty-pools ip-id)
            ))
            (new-distribution-id (+ (get distribution-id current-pool) u1))
        )
        (asserts! (> amount u0) err-invalid-price)
        
        ;; Transfer royalties to contract
        (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
        
        ;; Update royalty pool
        (map-set royalty-pools ip-id
            {
                total-amount: amount,
                distributed-amount: u0,
                distribution-id: new-distribution-id
            }
        )
        
        ;; Update IP asset stats
        (map-set ip-assets ip-id
            (merge ip-asset {total-royalties-collected: (+ (get total-royalties-collected ip-asset) amount)})
        )
        
        (ok new-distribution-id)
    )
)

;; Claim royalties for owned fractions
(define-public (claim-royalties (ip-id uint) (distribution-id uint))
    (let
        (
            (ip-asset (unwrap! (map-get? ip-assets ip-id) err-not-found))
            (royalty-pool (unwrap! (map-get? royalty-pools ip-id) err-no-royalties))
            (owner-fractions (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: tx-sender})))
            (total-fractions (get total-fractions ip-asset))
            (total-royalty (get total-amount royalty-pool))
            (owner-share (/ (* total-royalty owner-fractions) total-fractions))
            (already-claimed (default-to false (map-get? royalty-claims {ip-id: ip-id, distribution-id: distribution-id, owner: tx-sender})))
        )
        ;; Validate claim
        (asserts! (is-eq distribution-id (get distribution-id royalty-pool)) err-not-found)
        (asserts! (not already-claimed) err-unauthorized)
        (asserts! (> owner-fractions u0) err-insufficient-balance)
        (asserts! (> owner-share u0) err-no-royalties)
        
        ;; Mark as claimed
        (map-set royalty-claims
            {ip-id: ip-id, distribution-id: distribution-id, owner: tx-sender}
            true
        )
        
        ;; Update distributed amount
        (map-set royalty-pools ip-id
            (merge royalty-pool {distributed-amount: (+ (get distributed-amount royalty-pool) owner-share)})
        )
        
        ;; Transfer royalties to owner
        (try! (as-contract (stx-transfer? owner-share tx-sender (unwrap! (some tx-sender) err-transfer-failed))))
        
        (ok owner-share)
    )
)

;; Transfer fractions directly (P2P)
(define-public (transfer-fractions 
    (ip-id uint)
    (amount uint)
    (recipient principal))
    (let
        (
            (sender-balance (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: tx-sender})))
            (recipient-balance (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: recipient})))
        )
        (asserts! (is-some (map-get? ip-assets ip-id)) err-not-found)
        (asserts! (>= sender-balance amount) err-insufficient-balance)
        (asserts! (> amount u0) err-invalid-fraction)
        
        ;; Update balances
        (map-set fraction-balances
            {ip-id: ip-id, owner: tx-sender}
            (- sender-balance amount)
        )
        (map-set fraction-balances
            {ip-id: ip-id, owner: recipient}
            (+ recipient-balance amount)
        )
        
        (ok true)
    )
)

;; Read-only Functions

;; Get IP asset details
(define-read-only (get-ip-asset (ip-id uint))
    (ok (map-get? ip-assets ip-id))
)

;; Get fraction balance for an owner
(define-read-only (get-fraction-balance (ip-id uint) (owner principal))
    (ok (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: owner})))
)

;; Get listing details
(define-read-only (get-listing (listing-id uint))
    (ok (map-get? listings listing-id))
)

;; Get royalty pool info
(define-read-only (get-royalty-pool (ip-id uint))
    (ok (map-get? royalty-pools ip-id))
)

;; Check if royalties claimed
(define-read-only (has-claimed-royalties (ip-id uint) (distribution-id uint) (owner principal))
    (ok (default-to false (map-get? royalty-claims {ip-id: ip-id, distribution-id: distribution-id, owner: owner})))
)

;; Get platform balance
(define-read-only (get-platform-balance)
    (ok (var-get platform-balance))
)

;; Calculate claimable royalties
(define-read-only (get-claimable-royalties (ip-id uint) (distribution-id uint) (owner principal))
    (let
        (
            (ip-asset (map-get? ip-assets ip-id))
            (royalty-pool (map-get? royalty-pools ip-id))
            (owner-fractions (default-to u0 (map-get? fraction-balances {ip-id: ip-id, owner: owner})))
            (already-claimed (default-to false (map-get? royalty-claims {ip-id: ip-id, distribution-id: distribution-id, owner: owner})))
        )
        (match ip-asset
            asset-data
            (match royalty-pool
                pool-data
                (if (and 
                    (not already-claimed)
                    (is-eq distribution-id (get distribution-id pool-data))
                    (> owner-fractions u0))
                    (ok (/ (* (get total-amount pool-data) owner-fractions) (get total-fractions asset-data)))
                    (ok u0)
                )
                (ok u0)
            )
            (ok u0)
        )
    )
)