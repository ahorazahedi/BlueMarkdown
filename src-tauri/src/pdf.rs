//! Saves the current page as a paginated PDF with each system's own print engine.
use std::sync::mpsc::Sender;
use tauri::webview::PlatformWebview;

pub type Done = Sender<Result<(), String>>;

/// Width and height in points.
pub fn paper(name: &str) -> (f64, f64) {
    if name == "letter" { (612.0, 792.0) } else { (595.28, 841.89) }
}

const MARGIN: f64 = 51.0; // 18 mm

#[cfg(target_os = "macos")]
pub fn export(webview: PlatformWebview, path: String, size: (f64, f64), done: Done) {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject, ProtocolObject};
    use objc2::{define_class, msg_send, sel, AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSPrintingPaginationMode};
    use objc2_foundation::{NSCopying, NSSize, NSString, NSURL};
    use objc2_web_kit::WKWebView;

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = Done]
        struct PrintDelegate;

        impl PrintDelegate {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, _op: &NSPrintOperation, success: Bool, _ctx: *mut std::ffi::c_void) {
                let result = if success.as_bool() { Ok(()) } else { Err("macOS could not write the PDF.".to_string()) };
                let _ = self.ivars().send(result);
                // Balances the `into_raw` below: AppKit does not retain the delegate.
                unsafe { drop(Retained::from_raw(self as *const Self as *mut Self)) };
            }
        }
    );

    let mtm = MainThreadMarker::new().expect("with_webview runs on the main thread");
    unsafe {
        let view: &WKWebView = &*(webview.inner() as *const WKWebView);
        let Some(window) = view.window() else {
            let _ = done.send(Err("The window is closed.".into()));
            return;
        };
        let info: Retained<NSPrintInfo> = NSPrintInfo::sharedPrintInfo().copy();
        info.setPaperSize(NSSize::new(size.0, size.1));
        info.setTopMargin(MARGIN);
        info.setBottomMargin(MARGIN);
        info.setLeftMargin(MARGIN);
        info.setRightMargin(MARGIN);
        info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
        info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
        info.setHorizontallyCentered(false);
        info.setVerticallyCentered(false);
        info.setJobDisposition(NSPrintSaveJob);
        let url = NSURL::initFileURLWithPath(NSURL::alloc(), &NSString::from_str(&path));
        let url: &AnyObject = &url;
        info.dictionary().setObject_forKey(url, ProtocolObject::from_ref(NSPrintJobSavingURL));

        let op = view.printOperationWithPrintInfo(&info);
        op.setShowsPrintPanel(false);
        op.setShowsProgressPanel(false);
        // On a second thread WebKit waits for page content. On the main thread it cannot wait,
        // and now and then it saves blank pages.
        op.setCanSpawnSeparateThread(true);
        // Without a frame the print view is empty and the PDF comes out blank.
        if let Some(print_view) = op.view() {
            print_view.setFrame(view.bounds());
        }
        let delegate = PrintDelegate::alloc(mtm).set_ivars(done);
        let delegate: Retained<PrintDelegate> = msg_send![super(delegate), init];
        let delegate = Retained::into_raw(delegate);
        op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            &window,
            Some(&*(delegate as *const AnyObject)),
            Some(sel!(printOperationDidRun:success:contextInfo:)),
            std::ptr::null_mut(),
        );
    }
}

#[cfg(target_os = "linux")]
pub fn export(webview: PlatformWebview, path: String, size: (f64, f64), done: Done) {
    use gtk::{glib, PageSetup, PaperSize, PrintSettings, Unit};
    use webkit2gtk::{PrintOperation, PrintOperationExt};

    let uri = match glib::filename_to_uri(&path, None) {
        Ok(uri) => uri,
        Err(e) => {
            let _ = done.send(Err(e.to_string()));
            return;
        }
    };
    let settings = PrintSettings::new();
    settings.set_printer("Print to File");
    settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
    settings.set(gtk::PRINT_SETTINGS_OUTPUT_URI, Some(&uri));
    let setup = PageSetup::new();
    let name = if size.1 < 800.0 { "na_letter" } else { "iso_a4" };
    setup.set_paper_size(&PaperSize::new(Some(name)));
    setup.set_top_margin(MARGIN, Unit::Points);
    setup.set_bottom_margin(MARGIN, Unit::Points);
    setup.set_left_margin(MARGIN, Unit::Points);
    setup.set_right_margin(MARGIN, Unit::Points);

    let op = PrintOperation::new(&webview.inner());
    op.set_print_settings(&settings);
    op.set_page_setup(&setup);
    let failed = done.clone();
    op.connect_failed(move |_, e| {
        let _ = failed.send(Err(e.to_string()));
    });
    // The signal handler holds a reference, so the operation lives until it finishes.
    let keep = std::cell::RefCell::new(Some(op.clone()));
    op.connect_finished(move |_| {
        let _ = done.send(Ok(()));
        keep.borrow_mut().take();
    });
    op.print();
}

#[cfg(windows)]
pub fn export(webview: PlatformWebview, path: String, size: (f64, f64), done: Done) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
    use webview2_com::PrintToPdfCompletedHandler;
    use windows::core::{Interface, HSTRING};

    let run = || -> windows::core::Result<()> {
        unsafe {
            let core: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
            let env: ICoreWebView2Environment6 = webview.environment().cast()?;
            let settings = env.CreatePrintSettings()?;
            // WebView2 measures in inches.
            settings.SetPageWidth(size.0 / 72.0)?;
            settings.SetPageHeight(size.1 / 72.0)?;
            settings.SetMarginTop(MARGIN / 72.0)?;
            settings.SetMarginBottom(MARGIN / 72.0)?;
            settings.SetMarginLeft(MARGIN / 72.0)?;
            settings.SetMarginRight(MARGIN / 72.0)?;
            settings.SetShouldPrintBackgrounds(true)?;
            settings.SetShouldPrintHeaderAndFooter(false)?;
            let done = done.clone();
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                let _ = done.send(match result {
                    Ok(()) if ok => Ok(()),
                    Ok(()) => Err("Windows could not write the PDF. The file may be open in another app.".into()),
                    Err(e) => Err(e.to_string()),
                });
                Ok(())
            }));
            core.PrintToPdf(&HSTRING::from(path.as_str()), &settings, &handler)
        }
    };
    if let Err(e) = run() {
        let _ = done.send(Err(e.to_string()));
    }
}
