
Coroutines, introduced in C++20, bring a powerful mechanism for handling asynchronous operations, generators and cooperative multitasking.
Unlike conventional functions, which execute sequentially from start to return, coroutines are functions that can suspend and resume execution at specific points, effectively allowing you to pause execution, yield results, and return control to the caller without fully exiting the function.

## What Is a Coroutine?

A coroutine is a function that can _suspend_ itself and later be _resumed_, with its state (parameters, local variables, the point where it stopped) kept in between. An ordinary function is the special case that never suspends. It runs from the call to the return in one go.

There are two families of coroutines.

- **Stackful** coroutines (fibers, green threads) get a stack of their own. They can suspend anywhere, even deep inside functions they call.
- **Stackless** coroutines keep only their own frame. Only the coroutine body can suspend. A function it calls cannot suspend on its behalf.

C++20 coroutines are **stackless**. What survives a suspension is the _coroutine frame_, which holds the parameters, the locals that live across a suspension point, the promise object (more on that below) and where to continue. The frame is usually allocated on the heap. The compiler may elide that allocation when it can see the coroutine's whole lifetime.

## Introduction

Coroutines give you _cooperative multitasking_.
This is in contrast to _preemptive multitasking_—such as that implemented with threads—where the operating system arbitrarily decides when to suspend a task and switch context.
Coroutines, by contrast, give the programmer explicit control over when and where to suspend or resume execution, making them a lighter and more efficient alternative for certain asynchronous programming patterns.

When a coroutine is called, it doesn't necessarily run to completion. Instead, the caller gets back the coroutine's _return object_ (in this article a `Generator`), which wraps a _coroutine handle_ and through which the caller resumes the coroutine, reads its results and finally destroys it. This behavior introduces a level of flexibility and control that traditional functions simply do not possess.

Coroutines are useful wherever work has to wait, for example in the following cases.

- **Asynchronous I/O**.
  
  Efficiently suspending operations until data becomes available from a network or file system, avoiding costly thread blocking.
  
- **Event-driven systems**.
  
  Enabling highly responsive applications by reacting to incoming events without halting the system, while simultaneously maintaining clarity in control flow.
  
- **Lazy data generation**.
  
  Producing data incrementally, without needing to allocate or compute the entire sequence at once, thus optimizing memory and computation resources.

## Objective

In this article, we will implement a simple generator-like coroutine that produces a sequence of integers, yielding values incrementally as they are requested. Consider the following example.

```cpp
int main() {

    // Create the coroutine to count from 1 to 5
    Generator counter = simple_counter(1, 5);  

    // Iterate through the yielded values
    while (counter.next()) {

        // Output each yielded value
        std::cout << counter.get() << " ";  
    }

    std::cout << std::endl;
    return 0;
}
```

The expected output for this program would be the following.

```txt
1 2 3 4 5
```

The primary coroutine function we aim to implement is a generator that yields consecutive integers between a given start and end value.

```cpp
// Coroutine function that yields consecutive numbers
Generator simple_counter(int start, int end) {
    for (int i = start; i <= end; ++i) {
        // yield the current value
        co_yield i;
    }
}
```

In the code above, `co_yield` is the key operator introduced by C++20 coroutines. When encountered, it pauses the execution of the coroutine and returns a value to the caller. The coroutine can then be resumed from this point, maintaining the state of local variables.

Let’s break down the essential components involved in making this coroutine functional and efficient in C++20.

## Formal Definition

In C++20, coroutines are implemented under the hood as a **finite state machine (FSM)**—a widely-recognized computational model where the system resides in one of a finite number of states at any given time and transitions between states occur based on events. For coroutines, these transitions involve saving the current state of execution and potentially performing actions such as yielding a value or suspending execution.

Control over these state transitions in C++20 coroutines is achieved through three key operations.

- **`co_yield`**.  

    The `co_yield` operator suspends the coroutine while yielding a value back to the caller. It also allows a coroutine to generate a sequence of values over multiple suspensions, maintaining its state between yields. This makes it highly suitable for generator-style coroutines, where values are produced incrementally.

- **`co_return`**.  

    The `co_return` statement signals the completion of the coroutine, optionally with a final value. Once a coroutine encounters `co_return`, it cannot be resumed again. It moves to its final suspend point. Running off the end of the body behaves like `co_return;`.

- **`co_await`**.
  
    The `co_await` operator suspends the coroutine, handing control back to the caller, until a specific condition—typically represented as an asynchronous event—is met. When the awaited condition is fulfilled, the coroutine resumes execution at the point where it was suspended. The object that is awaited must be an **awaitable**, which means it must provide the following methods.

    1. `await_ready()` determines if the operation is ready to proceed or if it needs to suspend.
    2. `await_suspend()` suspends the coroutine and potentially schedules it to be resumed later.
    3. `await_resume()` returns the result of the awaited operation when the coroutine is resumed.

### State Transitions in Coroutines

The execution of a coroutine is driven by state transitions, which are managed by the `co_await`, `co_yield`, and `co_return` operations. These transitions occur between the following states.

1. **Initial State**.
    When a coroutine is first called, it enters the initial state. At this point, the function `promise_type::initial_suspend()` decides whether the coroutine should immediately suspend or continue execution. This gives the developer control over whether the coroutine begins running immediately or waits to be explicitly resumed.

2. **Running State**.  
    Once execution begins, the coroutine proceeds normally until it encounters a suspension point, such as a `co_await` or `co_yield`. Upon reaching these points, it returns control to the caller and moves into the suspended state.

3. **Suspended State**.  
    While suspended, the coroutine's frame—its parameters, the local variables that are still alive and the point to continue from—is preserved. There is no saved call stack. The frames of the functions the coroutine called are gone. At any point, the coroutine can be resumed, at which point it continues execution from the last suspension point, progressing toward its next suspension or completion.

4. **Final State**.  
    After the coroutine executes `co_return` (or runs off the end of its body, or lets an exception escape), it enters the final state. The function `promise_type::final_suspend()` then decides what happens to the frame. If it suspends, the frame stays alive, `done()` returns `true` and the owner must call `destroy()`. If it does not suspend, the frame is destroyed at once. A generator must suspend here, otherwise its later `done()` or `destroy()` would touch freed memory.

These operations and state transitions make it easier to manage asynchronous workflows, allowing for clear and efficient state management while maintaining a straightforward control flow. By combining these with custom `promise_type` objects and `awaitable` objects, C++20 coroutines offer a powerful abstraction for managing both synchronous and asynchronous tasks.

### Lifecycle of a Coroutine

The lifecycle of a coroutine is managed by these state transitions. The following diagram captures the transitions and operations.

```mermaid
stateDiagram-v2
    [*] --> Initial: coroutine called
    Initial: Initial State

    %% initial_suspend() decides
    Initial --> Running: suspend_never
    Initial --> Suspended: suspend_always

    Running: Running State
    Running --> Suspended: co_await / co_yield
    Running --> Final: co_return / end of body

    Suspended: Suspended State
    Suspended --> Running: resume()
    Suspended --> [*]: destroy()

    Final: Final State (final_suspend)
    Final --> [*]: destroy()
```

A coroutine only reaches `co_return` while it is running. From the suspended state it can only be resumed or destroyed. Destroying a suspended coroutine is allowed. The destructors of its live locals run, and the frame is freed.

## Implementing the Coroutine

When the compiler detects the presence of keywords like `co_yield`, `co_await`, or `co_return`, it automatically flags the function as a coroutine, which fundamentally changes its behavior. It then needs a promise type for it, so it looks up `std::coroutine_traits<R, Args...>::promise_type`, where `R` is the return type and `Args` the parameter types. By default this is simply `R::promise_type`, so our return type must have a **public** nested type (or alias) called `promise_type`. There is no "coroutine concept" in the standard library to satisfy. This lookup is the whole requirement on the return type.

Instead of following the conventional function model of entering, executing, and exiting, coroutines return an intermediate object (e.g. `Generator`) that encapsulates their state and enables suspension and resumption of execution. This returned object serves as the interface through which the coroutine interacts with the calling environment.

In our example, the coroutine will return an object of type `Generator`, which will function as a generator of integers. To fulfill the compiler’s expectations, we need to define a corresponding class, `Generator`, with a nested `promise_type`, a structure that mediates between the caller and the coroutine, orchestrating the coroutine's lifecycle, including suspension, resumption, and finalization.

Below is the skeletal structure of our generator `Generator`, which we will expand to implement the necessary coroutine mechanisms.

```cpp
class Generator {
public:
    // Required by the compiler to control the coroutine, must be public
    struct promise_type;  

    // constructor
    explicit Generator(std::coroutine_handle<promise_type> handle);   

private: 
    // Handle to control coroutine execution
    std::coroutine_handle<promise_type> coroutine_handle_; 
};
```

### The Heart of Coroutines - promise_type

The `promise_type` structure is the core component in C++20 coroutines, responsible for managing the coroutine’s internal state and interacting with the calling code. Whenever a coroutine is invoked, the compiler creates an instance of the `promise_type` inside the coroutine frame. The `promise_type` interface defines how the coroutine behaves at each phase of its execution, including initial suspension, resumption, final suspension, and error handling.

### What the Compiler Makes of the Body

The easiest way to see what each promise method is for is to look at what the compiler turns a coroutine body into. Roughly, in pseudo-code, it looks like this.

```cpp
// Pseudo-code for: Generator simple_counter(int start, int end) { body }
{
    // Allocate the frame, copy the parameters into it, create the promise
    promise_type promise;

    // Build the object the caller gets back; it is handed over
    // when the coroutine suspends for the first time (or finishes)
    Generator result = promise.get_return_object();

    co_await promise.initial_suspend();
    try {
        body
        // co_yield e;   becomes   co_await promise.yield_value(e);
        // co_return e;  becomes   promise.return_value(e); goto final_suspend;
        // co_return;    becomes   promise.return_void();   goto final_suspend;
        // running off the end of the body is the same as co_return;
    } catch (...) {
        promise.unhandled_exception();
    }
final_suspend:
    co_await promise.final_suspend();
    // If final_suspend() did not suspend, the frame is destroyed here
}
```

So every customisation point is a method of the promise, and every place where the coroutine may suspend is a `co_await` on an awaitable that the promise returns.

The `promise_type` must provide the following methods to manage coroutine state transitions.

```cpp
struct promise_type {
    // Returns the object that the coroutine will hand back to the caller
    Generator get_return_object();

    // Suspend execution immediately after starting
    std::suspend_always initial_suspend();

    // Suspend execution after the coroutine is done
    std::suspend_always final_suspend() noexcept;

    // Handle any exceptions that occur within the coroutine
    void unhandled_exception();
};
```

Key methods that must be implemented in `promise_type` include the following.

- **`Generator get_return_object()`**.  
    This method returns the object that will represent the coroutine's execution state to the caller. It is what the call `simple_counter(1, 5)` evaluates to. It is called right after the promise is created, before the body starts. In the case of a generator, it returns a `Generator` holding a handle to the coroutine, allowing the caller to resume or query the coroutine’s state.

    The typical implementation for this method is as follows.

    ```cpp
    Generator Generator::promise_type::get_return_object()  
    {
        // The coroutine_handle manages the lifetime and resumption of the coroutine
        return Generator{std::coroutine_handle<promise_type>::from_promise(*this)};  
    }
    ```

    Here, the `from_promise()` function creates a coroutine handle from the promise, which lives in the coroutine frame, providing the caller with full control over the coroutine’s lifecycle.

- **`std::suspend_always initial_suspend()`**.  
    This method determines whether the coroutine should suspend execution immediately upon creation. The return type must be an **awaitable**, which determines how the coroutine behaves at suspension points. Returning `std::suspend_always` ensures that the coroutine will suspend after being invoked, giving the caller control over when to resume execution.

    Here is an example implementation.

    ```cpp
    std::suspend_always Generator::promise_type::initial_suspend()  
    {  
        // The coroutine starts in a suspended state and must be resumed explicitly
        return {};  
    }
    ```

    In this case, we return `std::suspend_always`, indicating that the coroutine suspends right after its invocation, awaiting an explicit resume action.

- **`std::suspend_always final_suspend() noexcept`**.  
    This method is called when the coroutine reaches its end, either through a `co_return`, because the function runs to completion, or after `unhandled_exception()`. It decides whether the frame stays alive (suspend) or is destroyed at once (do not suspend). A generator must suspend here, because the `Generator` still holds the handle, and calls `done()` and later `destroy()` on it, which would touch freed memory if the frame were already gone. The method must be `noexcept`.

    Here is an example.

    ```cpp
    std::suspend_always Generator::promise_type::final_suspend() noexcept  
    {  
        // After the coroutine is done, it suspends one last time;
        // the Generator destroys it later
        return {};  
    }
    ```

    This final suspension is a key point in the coroutine’s lifecycle, giving the caller a chance to read the final state and then destroy the frame when it is done with it.

- **`void unhandled_exception()`**.

    This method defines the coroutine’s behavior when an exception is thrown inside the coroutine body and not explicitly handled. It is called inside the `catch (...)` shown above, so `std::current_exception()` is available. The simplest implementation terminates the program.

    ```cpp
    void Generator::promise_type::unhandled_exception()  
    {  
        // Terminate the program
        std::terminate();  
    }
    ```

    The usual pattern, though, is to store the exception in the promise and rethrow it to the caller the next time the caller talks to the coroutine, in `next()` or `get()`.

    ```cpp
    // In promise_type: std::exception_ptr exception_;
    void Generator::promise_type::unhandled_exception()  
    {  
        exception_ = std::current_exception();  
    }

    // In Generator::next(), after resume():
    if (coroutine_handle_.promise().exception_)
        std::rethrow_exception(coroutine_handle_.promise().exception_);
    ```

    After `unhandled_exception()` returns, the coroutine goes to its final suspend point, so `done()` is `true` from then on.

### The Awaitable Concept

The **awaitable** concept in C++ defines a set of rules for objects that can be used in conjunction with `co_await`. (It is a convention of the language, not a `concept` you can find in the standard library.) These objects determine whether a coroutine should suspend, what happens when it suspends, and how the coroutine resumes. In the context of coroutines, both `std::suspend_always` and `std::suspend_never` are common awaitables that provide predefined behavior for suspension.

- **`std::suspend_always`**.  
    This is an awaitable that always suspends the coroutine. It is used when the coroutine should explicitly suspend, allowing the caller to determine when to resume it.

    ```cpp
    struct std::suspend_always {
        bool await_ready() const noexcept { return false; }
        void await_suspend(std::coroutine_handle<>) const noexcept {}
        void await_resume() const noexcept {}
    };
    ```

  - `await_ready()` returns `false`, indicating that the coroutine should suspend.
  - `await_suspend()` is called once the coroutine is suspended. Here it does nothing, so control goes back to the caller.
  - `await_resume()` defines what happens when the coroutine resumes.

- **`std::suspend_never`**.  
    This awaitable ensures that the coroutine never suspends at a particular suspension point, allowing it to continue execution without interruption.

    ```cpp
    struct std::suspend_never {
        bool await_ready() const noexcept { return true; }
        void await_suspend(std::coroutine_handle<>) const noexcept {}
        void await_resume() const noexcept {}
    };
    ```

  - `await_ready()` returns `true`, meaning the coroutine does not suspend.
  - `await_suspend()` and `await_resume()` are no-ops, as no suspension occurs.

### Coroutine Operators

In C++20, coroutines use three keywords (`co_await`, `co_yield`, and `co_return`) to manage control flow, yielding values, awaiting asynchronous events, or signaling coroutine completion. A function that uses at least one of them is a coroutine. Unlike `operator+`, these are not operators you overload. The compiler translates them into calls on the promise (and on awaitables), as shown in the pseudo-code above, and the promise's methods are the customisation points. Which methods you need depends on the desired behavior—whether the coroutine should suspend while awaiting, yield intermediate results, or complete execution and return a value.

#### The Operator co_yield

The `co_yield` operator suspends the coroutine and returns control to the caller while also passing back a value.
`co_yield e` means `co_await promise.yield_value(e)`, so to support it the `promise_type` must implement `yield_value`, which returns an awaitable. It may be overloaded for different argument types. There is no form without a value, so `co_yield;` does not compile.

```cpp
struct promise_type {
    Generator get_return_object();
    std::suspend_always initial_suspend();
    std::suspend_always final_suspend() noexcept;
    void unhandled_exception();

    // Overload for yielding an integer value (e.g., `co_yield 5;`)
    std::suspend_always yield_value(int val);

    // Overload for yielding a string value (e.g., `co_yield "Hello";`)
    std::suspend_always yield_value(std::string val);
};
```

In the context of a generator design like `Generator`, the `yield_value` function is used to store or update the coroutine’s internal state (`value_`), which the user can later retrieve. However, coroutines are much more powerful and can solve more complex control flow problems than simple generators.

- **`awaitable yield_value(T)`**.

    This method is invoked when `co_yield` is used in the coroutine. It stores the value, and the awaitable it returns decides whether the coroutine suspends (for a generator, always). At this suspension point, the state of the coroutine is preserved, allowing it to resume at a later time. The caller can retrieve the yielded value while the coroutine is suspended.

    Here is an example implementation.

    ```cpp
    std::suspend_always promise_type::yield_value(int value) {
        value_ = value;  // Store the yielded value in the internal state
        return {};       // Suspend the coroutine
    }
    ```

Hence for our `Generator` example, we could define

```cpp
class Generator  
{  
 public:
    struct promise_type  
    { 
     public:  
        Generator get_return_object();  
        std::suspend_always initial_suspend();  
        std::suspend_always final_suspend() noexcept;   
        void unhandled_exception();  
    
        // Customise co_yield
        std::suspend_always yield_value(int val);
     public:
        friend class Generator;
        int value_{ 0 };  
    };

    // type alias to reduce code
    using handle_type = std::coroutine_handle<promise_type>;  

private:
    handle_type coroutine_handle_;
};
```

#### The Operator co_return

The `co_return` operator signals the end of a coroutine and allows the coroutine to return a value to the caller. The `promise_type` must implement `return_value(T)` or `return_void()` to support it, never both. A promise has either `return_value` (possibly overloaded) or `return_void`. Both return `void`, not an awaitable. They do not suspend anything, and `final_suspend()` follows right after them.

Here is an example.

```cpp
struct promise_type {
    Generator get_return_object();
    std::suspend_always initial_suspend();
    std::suspend_always final_suspend() noexcept;
    void unhandled_exception();

    // Either: return an integer value upon coroutine completion (e.g., `co_return 42;`)
    void return_value(int val);

    // Or: signal completion without a value (e.g., `co_return;`)
    // void return_void();
};
```

In the `Generator` example, we could implement `return_value` to handle a final result, or `return_void` simply to indicate that the coroutine has completed its execution.

- **`void return_value(T)`**.  

    This method is called when `co_return` is used with a value in the coroutine. It stores the final value in the promise, and then the coroutine goes to `final_suspend()`.

    ```cpp
    void Generator::promise_type::return_value(int val) {
        value_ = val;  // Store the final returned value
    }
    ```

    In this example, the `return_value` method stores the value passed to `co_return` in the `value_` field of the `promise_type`. Because `final_suspend()` suspends, the frame and the value survive until the `Generator` destroys them.

    Usage in a coroutine looks like this.

    ```cpp
    Generator simple_counter(int start, int end) {
        for (int i = start; i <= end; ++i) {
            co_yield i;
        }
        // Return a final result after the loop completes
        co_return end + 1;  
    }
    ```

    Careful, though. Our `while (counter.next())` loop never prints `6`. After `co_return` the coroutine sits at its final suspend point, `done()` is `true`, and `next()` returns `false`. The caller would have to read the value after the loop. For a generator, `return_value` is rarely what you want. It fits coroutines that produce one result, like a task.

- **`void return_void()`**.  

    This method is invoked when `co_return` is used without a value, and also when the body simply runs off its end. It marks the coroutine as complete. If the promise has no `return_void()`, running off the end of the body is undefined behaviour, so our final `Generator` needs it, even though `simple_counter` never writes `co_return`.

    ```cpp
    void Generator::promise_type::return_void() {
        // Nothing to store
    }
    ```

    In this case, the coroutine finishes without yielding or returning any specific value. The final suspension allows the coroutine's resources to be cleaned up in an orderly fashion.

    Usage in a coroutine looks like this.

    ```cpp
    Generator simple_counter(int start, int end) {
        for (int i = start; i <= end; ++i) {
            co_yield i;
        }
        // End the coroutine without returning a value (may be left out)
        co_return;
    }
    ```

### Managing the Coroutine Handle

In the above implementation, `std::coroutine_handle` manages the lifecycle of the coroutine. This handle acts as a lightweight wrapper that directly interfaces with the coroutine, allowing control over its execution. Every step of the coroutine goes through the handle—suspension, resumption, finalization, and cleanup.

Here is a more detailed explanation of the key functions of `std::coroutine_handle` used in our `Generator` example.

1. **`void destroy()`**.  
    The `destroy()` method is used to explicitly destroy the coroutine. It ensures that once the coroutine has completed its execution, its resources are properly cleaned up, preventing memory leaks. In our `Generator` class, we call `destroy()` within the destructor, ensuring that if the coroutine is still alive, it gets terminated and cleaned up before the `Generator` object goes out of scope.

    Here is an example of its usage in the destructor.

    ```cpp
    Generator::~Generator() {
        // Clean up coroutine resources
        if (coroutine_handle_) coroutine_handle_.destroy();  
    }
    ```

    A `coroutine_handle` is a plain pointer-like value. Copying it does not copy the frame. So if a `Generator` were copied, both copies would `destroy()` the same frame. `Generator` must therefore be move-only.

    ```cpp
    Generator(const Generator&) = delete;
    Generator& operator=(const Generator&) = delete;

    Generator(Generator&& other) noexcept
        : coroutine_handle_(std::exchange(other.coroutine_handle_, {})) {}

    Generator& operator=(Generator&& other) noexcept {
        if (this != &other) {
            if (coroutine_handle_) coroutine_handle_.destroy();
            coroutine_handle_ = std::exchange(other.coroutine_handle_, {});
        }
        return *this;
    }
    ```

2. **`void resume()`**.  
    The `resume()` method allows the coroutine to proceed from its last suspension point. This is used within the `next()` function, which resumes the coroutine and attempts to move it to the next `co_yield` or to its end. By invoking `resume()`, the coroutine's execution is continued until it either reaches another suspension point or completes execution.

3. **`bool done()`**.  
    The `done()` method checks whether the coroutine has reached its final suspend point and is no longer resumable. It returns `true` if the coroutine has completed execution. This is important for ensuring that the coroutine is not resumed after it has finished. In the `next()` function, `done()` is checked both before and after calling `resume()` to ensure that the coroutine is still active.

4. **`promise_type& promise()`**.  
    The `promise()` method provides access to the `promise_type` instance associated with the coroutine. It is needed because the `promise_type` holds the internal state of the coroutine, including the value that was last yielded or returned. The `promise()` method is used in the `get()` function to retrieve the current value yielded by the coroutine.

### Retrieving Values in the Generator

To allow interaction between the `Generator` generator and the caller, we need two essential methods.

- **`bool next()`**. This method continues the execution of the coroutine until it suspends again, either due to a `co_yield` or because it finished. It checks if the coroutine is done, resumes execution, and returns whether the coroutine has yielded a new value. If the coroutine has completed execution, it returns `false`.

    Here is the full implementation.

    ```cpp
    bool Generator::next() const  
    {  
       if (!coroutine_handle_ || coroutine_handle_.done()) return false;  

       // Resume the coroutine  
       coroutine_handle_.resume();  

       // Hand an exception from the body over to the caller
       if (coroutine_handle_.promise().exception_)
           std::rethrow_exception(coroutine_handle_.promise().exception_);

       // Check again if it's done after resuming  
       return !coroutine_handle_.done();
    }
    ```

    Before resuming the coroutine, we first ensure that the coroutine handle is properly initialized and that the coroutine has not already completed its execution. This is accomplished by checking if the handle is valid and if the coroutine is not in the _done_ state.

    Once confirmed, we can safely invoke the `resume()` method to move the coroutine forward to its next suspension point. The use of `co_yield` within the coroutine may return a value and suspend execution at multiple points before the function fully completes. After calling `resume()`, it is essential to check again whether the coroutine has reached its final state by invoking `done()`.

    If the resumption of the coroutine leads to its termination without yielding any additional values, we return `false`, indicating that the coroutine has completed its task. This prevents further attempts to resume a completed coroutine.

    This holds for `co_return` too, with or without a value. After it the coroutine is done, so `next()` returns `false` and the loop ends. A value passed to `co_return` is therefore never seen by the loop. Only `co_yield` produces values that `next()` reports.

- **`int get()`**. This method retrieves the current value yielded by the coroutine. It accesses the `promise_type` through the coroutine handle to fetch the stored value. This method should be called after `next()` returns `true`, indicating that the coroutine has successfully yielded a new value.
    Here is the full implementation.

    ```cpp
    int Generator::get() const  
    {  
        return coroutine_handle_.promise().value_;  
    }
    ```

    Here, the method accesses the `promise_type` instance via the `coroutine_handle_`, fetching the `value_` field, which stores the value yielded during the last `co_yield`.

## Awaiting with co_await

A generator only needs `co_yield`. The third keyword, `co_await`, is what makes coroutines useful for asynchronous code. The coroutine waits for something, and whoever completes that something resumes it.

`co_await x` works on an **awaitable**, an object with three methods.

| Method | Called | Purpose |
| --- | --- | --- |
| `bool await_ready()` | first | `true` means the result is already there and the coroutine does not suspend at all |
| `await_suspend(std::coroutine_handle<> h)` | after the coroutine has suspended | store `h` somewhere so it can be resumed later. Returning `void` hands control back to the caller (or resumer) |
| `await_resume()` | when the coroutine continues | its return value is the value of the whole `co_await` expression |

`await_suspend` may also return `bool` (`false` means "resume right away after all") or another coroutine handle to switch to, but `void` is enough here.

As an example, here is a one-shot event. A coroutine waits on it, and `main` sets it. The coroutine type is a minimal `Task` that starts at once and never suspends at the end, so its frame frees itself when it finishes.

```cpp
#include <coroutine>
#include <exception>
#include <iostream>

// A coroutine type that starts at once and never hands anything back
struct Task
{
    struct promise_type
    {
        Task get_return_object() { return {}; }
        std::suspend_never initial_suspend() noexcept { return {}; }
        std::suspend_never final_suspend() noexcept { return {}; }
        void return_void() noexcept {}
        void unhandled_exception() { std::terminate(); }
    };
};

// A one-shot event: co_await suspends until someone calls set()
class Event
{
public:
    bool await_ready() const noexcept { return is_set_; }

    void await_suspend(std::coroutine_handle<> waiter) noexcept { waiter_ = waiter; }

    int await_resume() const noexcept { return value_; }

    void set(int value)
    {
        value_ = value;
        is_set_ = true;
        if (waiter_) waiter_.resume();
    }

private:
    bool is_set_{ false };
    int value_{ 0 };
    std::coroutine_handle<> waiter_;
};

Task wait_for(Event& event)
{
    std::cout << "waiting\n";
    int value = co_await event;
    std::cout << "got " << value << "\n";
}

int main()
{
    Event event;
    wait_for(event);          // prints "waiting", then suspends
    std::cout << "main runs\n";
    event.set(42);            // resumes the coroutine: prints "got 42"
}
```

Here is the output.

```txt
waiting
main runs
got 42
```

The call `wait_for(event)` returns to `main` as soon as the coroutine suspends in `co_await event`. Later `set()` resumes it, on the thread that calls `set()`. Replace `main` by an event loop, a thread pool or an I/O completion callback, and the same three methods are how asynchronous libraries are built.

## The Complete Program

Putting everything together, with `return_void()`, exception forwarding and move-only ownership, gives the complete program.

```cpp
#include <coroutine>
#include <exception>
#include <iostream>
#include <utility>

class Generator
{
public:
    struct promise_type
    {
        int value_{ 0 };
        std::exception_ptr exception_;

        Generator get_return_object()
        {
            return Generator{ handle_type::from_promise(*this) };
        }

        // Start suspended: the body runs on the first next()
        std::suspend_always initial_suspend() noexcept { return {}; }

        // Stay suspended at the end, so done() and destroy() remain valid
        std::suspend_always final_suspend() noexcept { return {}; }

        std::suspend_always yield_value(int value) noexcept
        {
            value_ = value;
            return {};
        }

        // Running off the end of the body is the same as co_return;
        void return_void() noexcept {}

        void unhandled_exception() { exception_ = std::current_exception(); }
    };

    using handle_type = std::coroutine_handle<promise_type>;

    explicit Generator(handle_type handle) : coroutine_handle_(handle) {}

    // Move-only: exactly one Generator owns the coroutine frame
    Generator(const Generator&) = delete;
    Generator& operator=(const Generator&) = delete;

    Generator(Generator&& other) noexcept
        : coroutine_handle_(std::exchange(other.coroutine_handle_, {}))
    {
    }

    Generator& operator=(Generator&& other) noexcept
    {
        if (this != &other) {
            if (coroutine_handle_) coroutine_handle_.destroy();
            coroutine_handle_ = std::exchange(other.coroutine_handle_, {});
        }
        return *this;
    }

    ~Generator()
    {
        if (coroutine_handle_) coroutine_handle_.destroy();
    }

    bool next() const
    {
        if (!coroutine_handle_ || coroutine_handle_.done()) return false;

        coroutine_handle_.resume();

        // An exception left the body: hand it to the caller
        if (coroutine_handle_.promise().exception_)
            std::rethrow_exception(coroutine_handle_.promise().exception_);

        return !coroutine_handle_.done();
    }

    int get() const { return coroutine_handle_.promise().value_; }

private:
    handle_type coroutine_handle_;
};

// Coroutine function that yields consecutive numbers
Generator simple_counter(int start, int end)
{
    for (int i = start; i <= end; ++i) {
        co_yield i;
    }
}

int main()
{
    // Create the coroutine to count from 1 to 5
    Generator counter = simple_counter(1, 5);

    // Iterate through the yielded values
    while (counter.next()) {
        std::cout << counter.get() << " ";
    }

    std::cout << std::endl;
    return 0;
}
```

Compiled with `g++ -std=c++20` or `clang++ -std=c++20`, it prints `1 2 3 4 5`.

> [!NOTE] C++23
> C++23 ships a ready-made `std::generator<T>` in `<generator>`, which can be used in a range-based `for` loop.
