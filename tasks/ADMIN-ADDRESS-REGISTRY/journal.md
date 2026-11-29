# Journal

- Claimed by OpenCode in a dedicated worktree based on `origin/main`. The referenced review and collaboration docs had been removed from the tree; consulted their last tracked versions and the existing staff incident lifecycle decision.
- Reused the running DSH registry through the existing private socket rather than adding a registry copy to the admin image. The new search uses the same house matcher as agent facts; existing staff mutation routes and authorization are unchanged.
- Follow-up: replaced the dropdown with debounced inline suggestions. Added a DSH street index for prefix search; exact agent lookups and incident mutations retain their original behavior.
