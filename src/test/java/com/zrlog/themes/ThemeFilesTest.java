package com.zrlog.themes;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.TimeZone;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

import static org.junit.jupiter.api.Assertions.*;

class ThemeFilesTest {
    @TempDir Path temp;
    Path source;

    @Test void livePreviewWaitsForTemplateChangesOnly() {
        Path template = Path.of("detail.ftl"), sheet = Path.of("css/style.css");
        var before = Map.of(template, "old", sheet, "v1");
        assertFalse(PreviewRuntime.templatesChanged(before, Map.of(template, "old", sheet, "v2")));
        assertTrue(PreviewRuntime.templatesChanged(before, Map.of(template, "new", sheet, "v1")));
        assertTrue(PreviewRuntime.templatesChanged(before, Map.of(sheet, "v1")));
        assertTrue(PreviewRuntime.templatesChanged(Map.of(), before));
    }

    @BeforeEach void prepare() throws Exception {
        source = temp.resolve("template-example");
        ThemeFiles.copyTree(Path.of("starter"), source);
    }

    @Test void packagingIsReproducibleAcrossTimeZonesAndExcludesDevelopmentAndSecrets() throws Exception {
        Files.writeString(source.resolve(".env"), "secret=fixture");
        Files.writeString(source.resolve("css/private.key"), "fixture");
        Files.writeString(source.resolve("css/credentials.js"), "fixture");
        Files.writeString(source.resolve("css/site.db"), "fixture");
        Files.createDirectory(source.resolve(".git"));
        Files.writeString(source.resolve(".git/config"), "fixture");
        Path first = ThemeFiles.pack(source, temp.resolve("one/template-example.zip"));
        TimeZone previous = TimeZone.getDefault();
        Path second;
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"));
            second = ThemeFiles.pack(source, temp.resolve("two/template-example.zip"));
        } finally { TimeZone.setDefault(previous); }
        assertArrayEquals(Files.readAllBytes(first), Files.readAllBytes(second));
        try (ZipFile zip = new ZipFile(first.toFile())) {
            assertNotNull(zip.getEntry("index.ftl"));
            assertNotNull(zip.getEntry("css/style.css"));
            for (String excluded : new String[]{"README.md", ".env", ".git/config", "css/private.key", "css/credentials.js", "css/site.db"}) assertNull(zip.getEntry(excluded), excluded);
        }
    }

    @Test void missingAndEscapingIncludesFail() throws Exception {
        for (String include : new String[]{"missing.ftl", "../outside.ftl"}) {
            Files.writeString(source.resolve("index.ftl"), "<#include \"" + include + "\">");
            assertThrows(IllegalArgumentException.class, () -> ThemeFiles.check(source));
        }
    }

    @Test void rejectsTheOldArrayConfigFormat() throws Exception {
        Files.writeString(source.resolve("setting/config-form.json"), "[{\"name\":\"introText\"}]");
        assertThrows(IllegalArgumentException.class, () -> ThemeFiles.check(source));
    }

    @Test void refusesSymlinkInPackageAndPreview() throws Exception {
        Path outside = Files.writeString(temp.resolve("outside.css"), "fixture");
        Files.createSymbolicLink(source.resolve("css/outside.css"), outside);
        assertThrows(IllegalArgumentException.class, () -> ThemeFiles.check(source));
    }

    @Test void validatesWholeZipBeforeExtractingTraversal() throws Exception {
        Path archive = temp.resolve("malicious.zip");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(archive))) {
            for (String name : new String[]{"safe.txt", "../outside.txt"}) {
                zip.putNextEntry(new ZipEntry(name)); zip.write("fixture".getBytes()); zip.closeEntry();
            }
        }
        assertThrows(IllegalArgumentException.class, () -> ThemeFiles.extract(archive, temp.resolve("unpacked")));
        assertFalse(Files.exists(temp.resolve("unpacked/safe.txt")));
        assertFalse(Files.exists(temp.resolve("outside.txt")));
    }

    @Test void refusesCorruptRuntimeCacheWithoutDownloading() throws Exception {
        Path cache = Files.createDirectory(temp.resolve(".cache"));
        Files.createDirectory(temp.resolve("preview"));
        Files.writeString(temp.resolve("preview/runtime.lock.json"), "{\"url\":\"https://example.invalid/runtime.zip\",\"sha256\":\"bad\"}");
        Files.writeString(cache.resolve("runtime.zip"), "corrupt");
        assertThrows(IllegalArgumentException.class, () -> PreviewRuntime.download(temp));
    }

    @Test void liveConfigTracksAddedAndRemovedKeys() throws Exception {
        Path values = Files.writeString(temp.resolve("values.json"), "{\"caption\":\"Light\"}");
        assertThrows(IllegalArgumentException.class, () -> PreviewRuntime.readSettings(source, values));
        Path schema = source.resolve("setting/config-form.json");
        Files.writeString(schema, "{\"caption\":{\"label\":\"Photo\",\"type\":\"text\"}}");
        var state = PreviewRuntime.readSettings(source, values);
        assertEquals("Light", state.get("caption").getAsString());
        Path live = temp.resolve("live.json");
        PreviewRuntime.publish(live, ThemeFiles.check(source), state, 123);
        var first = ThemeFiles.json(live);
        assertEquals(state, first.get("settings"));
        assertEquals(123, first.get("ready").getAsInt());
        Files.delete(schema);
        assertThrows(IllegalArgumentException.class, () -> PreviewRuntime.readSettings(source, values));
        PreviewRuntime.publish(live, null, null, 0);
        var error = ThemeFiles.json(live);
        assertFalse(error.get("valid").getAsBoolean());
        assertFalse(error.has("settings"));
        assertNotEquals(first.get("revision"), error.get("revision"));
        Files.writeString(values, "{}");
        assertTrue(PreviewRuntime.readSettings(source, values).isEmpty());
    }

    @Test void badTranslationDoesNotPublishOtherPendingEdits() throws Exception {
        Path destination = temp.resolve("site");
        var previous = ThemeFiles.sync(source, destination, Map.of());
        Path css = Path.of("css/style.css");
        String original = Files.readString(destination.resolve(css));
        Files.writeString(source.resolve(css), "p {color: black}");
        Path language = source.resolve("language/i18n_en_US.properties");
        Files.writeString(language, "navigation=\\uNOPE");
        assertThrows(IllegalArgumentException.class, () ->
                ThemeFiles.sync(source, destination, previous, ThemeFiles.files(source), true));
        assertEquals(original, Files.readString(destination.resolve(css)));
        Files.writeString(language, "navigation=Overview");
        var current = ThemeFiles.sync(source, destination, previous, ThemeFiles.files(source), true);
        assertEquals("p {color: black}", Files.readString(destination.resolve(css)));
        assertSame(current, ThemeFiles.sync(source, destination, current, ThemeFiles.files(source), true));
    }

    @Test void previewSyncHandlesAddChangeAndRemove() throws Exception {
        Path destination = temp.resolve("preview");
        var state = ThemeFiles.sync(source, destination, Map.of());
        Path added = Files.writeString(source.resolve("css/new.css"), "body { color: red }");
        state = ThemeFiles.sync(source, destination, state);
        assertEquals(Files.readString(added), Files.readString(destination.resolve("css/new.css")));
        Files.writeString(added, "body { color: purple }");
        state = ThemeFiles.sync(source, destination, state);
        assertEquals(Files.readString(added), Files.readString(destination.resolve("css/new.css")));
        Files.delete(added);
        ThemeFiles.sync(source, destination, state);
        assertFalse(Files.exists(destination.resolve("css/new.css")));
    }
}
