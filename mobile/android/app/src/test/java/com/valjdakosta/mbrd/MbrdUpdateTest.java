package com.valjdakosta.mbrd;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The version comparison MbrdUpdate uses to decide whether a release is newer.
 *  The release tag and the installed versionName both read "1.0.967"; copies
 *  from before that read "0.309" or "1.0". A port of FileAnalyser's
 *  AnrUpdateTest. */
public class MbrdUpdateTest {

    @Test
    public void newerReleasesWin() {
        assertTrue(MbrdUpdate.newer("0.310.0", "0.309"));
        assertTrue(MbrdUpdate.newer("0.1000.0", "0.999"));
        assertTrue(MbrdUpdate.newer("1.0.0", "0.999"));
        assertTrue(MbrdUpdate.newer("1.0.967", "1.0"));
        assertTrue(MbrdUpdate.newer("1.0.1000", "1.0.999"));
    }

    @Test
    public void sameOrOlderDoesNot() {
        assertFalse(MbrdUpdate.newer("0.310.0", "0.310"));
        assertFalse(MbrdUpdate.newer("0.309.0", "0.310"));
        assertFalse(MbrdUpdate.newer("0.99.0", "0.100"));
    }

    @Test
    public void junkNeverCountsAsNewer() {
        assertFalse(MbrdUpdate.newer("", "0.310"));
        assertFalse(MbrdUpdate.newer("latest", "0.310"));
    }
}
