// Temporary display for the headless Intel macOS runner. No app clock overrides.
#import <Cocoa/Cocoa.h>
#import <CoreGraphics/CoreGraphics.h>

@interface CGVirtualDisplayDescriptor : NSObject
@property(copy) NSString *name;
@property unsigned int maxPixelsWide, maxPixelsHigh, vendorID, productID, serialNum;
@property CGSize sizeInMillimeters;
@property(strong) dispatch_queue_t queue;
@end
@interface CGVirtualDisplayMode : NSObject
- (id)initWithWidth:(unsigned int)width height:(unsigned int)height refreshRate:(double)hz;
@end
@interface CGVirtualDisplaySettings : NSObject
@property(copy) NSArray *modes;
@property unsigned int hiDPI;
@end
@interface CGVirtualDisplay : NSObject
- (id)initWithDescriptor:(CGVirtualDisplayDescriptor *)descriptor;
- (BOOL)applySettings:(CGVirtualDisplaySettings *)settings;
@property(readonly) CGDirectDisplayID displayID;
@end

int main(int argc, char **argv) {
  @autoreleasepool {
    if (argc != 2 || !getenv("GITHUB_ACTIONS")) return 1;
    CGDirectDisplayID old = CGMainDisplayID();
    CGVirtualDisplayDescriptor *d = [NSClassFromString(@"CGVirtualDisplayDescriptor") new];
    d.queue = dispatch_get_main_queue();
    d.name = @"NexNote CI 60Hz";
    d.vendorID = 0x1717;
    d.productID = 11;
    d.serialNum = 1234;
    d.maxPixelsWide = 1920;
    d.maxPixelsHigh = 1080;
    d.sizeInMillimeters = CGSizeMake(509, 286);
    __attribute__((objc_precise_lifetime)) CGVirtualDisplay *screen =
      [[NSClassFromString(@"CGVirtualDisplay") alloc] initWithDescriptor:d];
    if (!screen) return 2;
    CGVirtualDisplaySettings *s = [NSClassFromString(@"CGVirtualDisplaySettings") new];
    s.hiDPI = 0;
    s.modes = @[[[NSClassFromString(@"CGVirtualDisplayMode") alloc]
        initWithWidth:1920 height:1080 refreshRate:60.0]];
    if (![screen applySettings:s]) return 3;
    [NSThread sleepForTimeInterval:2];
    CGDisplayConfigRef config;
    if (CGBeginDisplayConfiguration(&config) ||
        CGConfigureDisplayOrigin(config, old, 1920, 0) ||
        CGConfigureDisplayOrigin(config, screen.displayID, 0, 0) ||
        CGCompleteDisplayConfiguration(config, kCGConfigureForSession)) return 4;
    [NSThread sleepForTimeInterval:2];
    if (CGMainDisplayID() != screen.displayID) return 5;
    [@"ready" writeToFile:[NSString stringWithUTF8String:argv[1]]
              atomically:YES encoding:NSUTF8StringEncoding error:nil];
    [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2400]];
  }
}
