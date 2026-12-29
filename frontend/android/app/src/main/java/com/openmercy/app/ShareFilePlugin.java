package com.openmercy.app;

import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/** Saves a picture the page made (a win card) where the share sheet can read it. */
@CapacitorPlugin(name = "ShareFile")
public class ShareFilePlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        // getName() drops any folder, so the file cannot land outside the cache.
        File file = new File(getContext().getCacheDir(), new File(call.getString("name", "open-mercy.png")).getName());
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
        } catch (IOException | IllegalArgumentException e) {
            call.reject("Could not save the picture", e);
            return;
        }
        call.resolve(new JSObject().put("uri", Uri.fromFile(file).toString()));
    }
}
