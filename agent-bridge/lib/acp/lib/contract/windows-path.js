/** Compare Windows path spellings without folding potentially case-sensitive directory and file names. */
export function windowsPathForComparison(path) {
    return path.replaceAll('\\', '/').replace(/^[a-z]:(?=\/)/, (drive) => drive.toUpperCase());
}
//# sourceMappingURL=windows-path.js.map