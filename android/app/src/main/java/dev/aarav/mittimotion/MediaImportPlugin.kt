package dev.aarav.mittimotion

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File

/**
 * Native media/project import + export save for MittiMotion.
 *
 * `openFiles` launches the Storage Access Framework picker, copies every picked content
 * URI into the app's private files dir (so the WebView can stream it through
 * `Capacitor.convertFileSrc`) and returns { handle, name, size, mime, local }.
 *
 * `saveExport` copies an already-written cache file into MediaStore Downloads (no storage
 * permission needed on API 30+) and returns its content:// URI.
 *
 * `reveal` opens the system chooser for a content:// URI or an app-private file.
 */
@CapacitorPlugin(name = "MediaImport")
class MediaImportPlugin : Plugin() {

    private val requestCodeOpenFiles = 7711

    @PluginMethod
    fun openFiles(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            val mimeTypes = call.getArray("mimeTypes")?.let { array ->
                (0 until array.length()).mapNotNull { index -> array.optString(index) }
            }
            if (!mimeTypes.isNullOrEmpty()) {
                putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
            }
        }
        startActivityForResult(call, intent, "openFilesResult")
    }

    @ActivityCallback
    private fun openFilesResult(call: PluginCall?, result: androidx.activity.result.ActivityResult) {
        if (call == null) return
        if (result.resultCode != Activity.RESULT_OK) {
            call.resolve(JSObject().put("files", com.getcapacitor.JSArray()))
            return
        }
        val data = result.data
        val uris = mutableListOf<Uri>()
        val clip = data?.clipData
        if (clip != null) {
            for (index in 0 until clip.itemCount) uris.add(clip.getItemAt(index).uri)
        } else if (data?.data != null) {
            uris.add(data.data as Uri)
        }
        Thread {
            val files = com.getcapacitor.JSArray()
            for (uri in uris) {
                val copied = copyIntoSandbox(uri)
                if (copied != null) files.put(copied)
            }
            call.resolve(JSObject().put("files", files))
        }.start()
    }

    private fun sanitizeDisplayName(raw: String?): String {
        val fallback = "import-${System.currentTimeMillis()}"
        if (raw.isNullOrBlank()) return fallback
        val cleaned = raw.replace(Regex("[^A-Za-z0-9._-]"), "_")
        return if (cleaned.isBlank()) fallback else cleaned
    }

    private fun uniqueName(dir: File, name: String): String {
        var candidate = name
        var counter = 1
        while (File(dir, candidate).exists()) {
            val dot = name.lastIndexOf('.')
            candidate = if (dot > 0) {
                "${name.substring(0, dot)}-$counter${name.substring(dot)}"
            } else {
                "$name-$counter"
            }
            counter += 1
        }
        return candidate
    }

    private fun copyIntoSandbox(uri: Uri): JSObject? {
        val resolver = context.contentResolver
        var displayName: String? = null
        var size = 0L
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (nameIndex >= 0 && !cursor.isNull(nameIndex)) displayName = cursor.getString(nameIndex)
                        val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex)
                    }
                }
        } catch (_: Exception) {
            // Some providers do not expose a cursor; fall back to a generated name.
        }
        val mime = resolver.getType(uri) ?: "application/octet-stream"
        val mediaDir = File(context.filesDir, "media").apply { mkdirs() }
        val fileName = uniqueName(mediaDir, sanitizeDisplayName(displayName))
        val destination = File(mediaDir, fileName)
        return try {
            resolver.openInputStream(uri)?.use { input ->
                destination.outputStream().use { output -> input.copyTo(output, 128 * 1024) }
            } ?: return null
            val result = JSObject()
            result.put("handle", destination.absolutePath)
            result.put("name", displayName ?: fileName)
            result.put("size", destination.length())
            result.put("mime", mime)
            result.put("local", true)
            if (size > 0 && destination.length() != size) {
                // Copy still succeeded; report the bytes actually written.
                result.put("size", destination.length())
            }
            result
        } catch (_: Exception) {
            destination.delete()
            null
        }
    }

    @PluginMethod
    fun saveExport(call: PluginCall) {
        val sourcePath = call.getString("sourcePath")
        val displayName = sanitizeDisplayName(call.getString("name"))
        val mime = call.getString("mime") ?: "video/mp4"
        if (sourcePath.isNullOrBlank()) {
            call.reject("sourcePath is required")
            return
        }
        Thread {
            try {
                val sourceUri = Uri.parse(sourcePath)
                val source = File(
                    if (sourceUri.scheme == "file") sourceUri.path ?: sourcePath else sourcePath
                )
                if (!source.exists()) {
                    call.reject("Export file not found: ${source.absolutePath}")
                    return@Thread
                }
                val resolver = context.contentResolver
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                    // API 26-28 have no MediaStore.Downloads. Write into the app's own external
                    // Downloads directory instead: no storage permission is needed, and the file
                    // is still reachable through `reveal`.
                    val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                        ?: File(context.filesDir, "Downloads")
                    dir.mkdirs()
                    val target = File(dir, uniqueName(dir, displayName))
                    source.inputStream().use { input ->
                        target.outputStream().use { output -> input.copyTo(output, 128 * 1024) }
                    }
                    val result = JSObject()
                    result.put("uri", Uri.fromFile(target).toString())
                    result.put("name", target.name)
                    result.put("location", "App files/Downloads")
                    call.resolve(result)
                    return@Thread
                }
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, displayName)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val collection = MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                val itemUri = resolver.insert(collection, values)
                if (itemUri == null) {
                    call.reject("Could not create a Downloads entry")
                    return@Thread
                }
                try {
                    resolver.openOutputStream(itemUri)?.use { output ->
                        source.inputStream().use { input -> input.copyTo(output, 128 * 1024) }
                    } ?: throw IllegalStateException("Could not open Downloads output stream")
                    values.clear()
                    values.put(MediaStore.Downloads.IS_PENDING, 0)
                    resolver.update(itemUri, values, null, null)
                    val result = JSObject()
                    result.put("uri", itemUri.toString())
                    result.put("name", displayName)
                    result.put("location", "Downloads")
                    call.resolve(result)
                } catch (error: Exception) {
                    resolver.delete(itemUri, null, null)
                    call.reject("Could not write export: ${error.message}")
                }
            } catch (error: Exception) {
                call.reject("Export save failed: ${error.message}")
            }
        }.start()
    }

    @PluginMethod
    fun reveal(call: PluginCall) {
        val raw = call.getString("uri")
        if (raw.isNullOrBlank()) {
            call.reject("uri is required")
            return
        }
        try {
            val uri: Uri = if (raw.startsWith("content://")) {
                Uri.parse(raw)
            } else {
                val path = if (raw.startsWith("file://")) Uri.parse(raw).path ?: raw else raw
                FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", File(path))
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "*/*")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(intent, "Open")
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(chooser)
            call.resolve(JSObject().put("opened", true))
        } catch (error: Exception) {
            call.reject("Could not open file: ${error.message}")
        }
    }
}
