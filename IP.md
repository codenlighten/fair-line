# IP records

| Date | Covers | Type | Record hash | Signer | Tag |
|---|---|---|---|---|---|
| 2026-12-02 | Commit `4838adf`: fair-line's implementation, tests and documentation. No authorship claimed in the published margin-removal methods it implements (multiplicative, additive, power, Shin 1993), in The Odds API or its documented interface, or in third-party tooling. | software, hash-only | [`fc3fcbedeb1fe0245de830f6613a7d828e0883eca5029774939c77c2c2055ca2`](https://iptrust.org/v/fc3fcbedeb1fe0245de830f6613a7d828e0883eca5029774939c77c2c2055ca2) | Gregory J. Ward | `ip-2026-12-02` |

A record is evidence that the committed content existed by the time of its anchor and that the signer made
the statement; it does not create or register any right. Anchoring completes some hours after submission.

## Verifying

Verification needs the evidence package for the record, which the author holds and which is not committed
here. With it in `.iptrust/`:

```
git worktree add /tmp/at-tag-fair-line ip-2026-12-02
cp -r .iptrust /tmp/at-tag-fair-line/
(cd /tmp/at-tag-fair-line && iptrust2 verify fc3fcbedeb1fe0245de830f6613a7d828e0883eca5029774939c77c2c2055ca2 --fetch-headers)
git worktree remove --force /tmp/at-tag-fair-line
```

Expect `verdict: valid` and `content: matched` once both chains have anchored.
