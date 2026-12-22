#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <stdbool.h>

extern void pet_dock_settings(void);
extern void pet_dock_show(void);
extern void pet_dock_disable_pass_through(void);
extern void pet_dock_reset(void);

@interface PetDockActions : NSObject
+ (void)openSettings:(id)sender;
+ (void)showPet:(id)sender;
+ (void)disablePassThrough:(id)sender;
+ (void)resetPosition:(id)sender;
@end

@implementation PetDockActions
+ (void)openSettings:(id)sender { (void)sender; pet_dock_settings(); }
+ (void)showPet:(id)sender { (void)sender; pet_dock_show(); }
+ (void)disablePassThrough:(id)sender { (void)sender; pet_dock_disable_pass_through(); }
+ (void)resetPosition:(id)sender { (void)sender; pet_dock_reset(); }
@end

// AppKit asks its existing application delegate for this menu on the main thread.
static NSMenu *petDockMenu(id delegate, SEL command, NSApplication *app) {
    (void)delegate;
    (void)command;
    (void)app;
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@""];
    [menu addItemWithTitle:@"Настройки…" action:@selector(openSettings:) keyEquivalent:@""].target = PetDockActions.class;
    [menu addItem:[NSMenuItem separatorItem]];
    [menu addItemWithTitle:@"Показать питомца" action:@selector(showPet:) keyEquivalent:@""].target = PetDockActions.class;
    [menu addItemWithTitle:@"Выключить клики насквозь" action:@selector(disablePassThrough:) keyEquivalent:@""].target = PetDockActions.class;
    [menu addItemWithTitle:@"Сбросить позицию" action:@selector(resetPosition:) keyEquivalent:@""].target = PetDockActions.class;
    return menu;
}

bool install_pet_dock_menu(void) {
    id delegate = NSApp.delegate;
    if (!delegate || [delegate respondsToSelector:@selector(applicationDockMenu:)]) return false;
    return class_addMethod([delegate class], @selector(applicationDockMenu:), (IMP)petDockMenu, "@@:@");
}

void set_pet_overlay(NSWindow *window, bool enabled) {
    NSWindowCollectionBehavior behavior = window.collectionBehavior;
    behavior &= ~(NSWindowCollectionBehaviorFullScreenPrimary | NSWindowCollectionBehaviorFullScreenNone | NSWindowCollectionBehaviorFullScreenAuxiliary);
    if (enabled) behavior |= NSWindowCollectionBehaviorFullScreenAuxiliary;
    if ([NSProcessInfo.processInfo isOperatingSystemAtLeastVersion:(NSOperatingSystemVersion){13, 0, 0}]) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability-new"
        behavior &= ~(NSWindowCollectionBehaviorPrimary | NSWindowCollectionBehaviorAuxiliary | NSWindowCollectionBehaviorCanJoinAllApplications);
        if (enabled) behavior |= NSWindowCollectionBehaviorCanJoinAllApplications;
#pragma clang diagnostic pop
    }
    window.collectionBehavior = behavior;
}
