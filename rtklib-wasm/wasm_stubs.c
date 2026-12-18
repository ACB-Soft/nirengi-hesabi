/* WebAssembly (WASI) shims for RTKLIB.
 * system(): no shell in the browser; RTKLIB only uses it for external
 * decompression (uncompress) and exec commands, which are not needed when
 * inputs are passed as plain text files. Returning -1 makes RTKLIB treat the
 * command as failed and fall back to reading the file as-is. */
int system(const char *cmd) { (void)cmd; return -1; }
