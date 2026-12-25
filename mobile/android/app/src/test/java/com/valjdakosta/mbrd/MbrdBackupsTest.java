package com.valjdakosta.mbrd;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import org.junit.Test;

/** MbrdBackups on a rename. Desktop twin: tests/desktop-backups.test.js.
 *  Runs on the host (gradlew testDebugUnitTest). */
public class MbrdBackupsTest {

    @Test
    public void aRenamedBoardTakesItsCopiesAlong() throws IOException {
        File root = Files.createTempDirectory("mbrd-backups").toFile();
        File dir = new File(root, MbrdBackups.DIR);
        File from = new File(root, "Kitchen.mbrd");
        File to = new File(root, "Bath.mbrd");
        Files.write(to.toPath(), "deleted".getBytes());
        MbrdBackups.keep(to, dir, 1000);
        assertTrue(to.delete());
        Files.write(from.toPath(), "mine".getBytes());
        MbrdBackups.keep(from, dir, 2000);
        assertTrue(from.renameTo(to));
        MbrdBackups.move(from, to, dir, 3000);

        File folder = MbrdBackups.folderFor(dir, to);
        File[] mine = folder.listFiles();
        assertEquals(1, mine.length);
        assertArrayEquals("mine".getBytes(), Files.readAllBytes(mine[0].toPath()));
        // The deleted board's copy is set aside: not mixed in, and not lost.
        assertEquals(1, new File(dir, folder.getName() + "-3000").listFiles().length);
        assertFalse(MbrdBackups.folderFor(dir, from).exists());
        MbrdRoot.deleteTree(root);
    }
}
